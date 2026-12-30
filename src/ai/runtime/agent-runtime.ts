import { Agent } from '@earendil-works/pi-agent-core';
import type {
  AgentMessage,
  BeforeToolCallResult,
  FinishTurn,
} from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { AgentEventEmitter } from './agent-events';
import type { AgentRunOptions, AgentRunResult, AgentUsage } from '../types/agent';
import type { AgentRuntimeDeps } from '../agent/agent-factory-types';
import { AgentEventQueue } from './agent-events';
import { AgentLifecycle, type AgentLifecyclePhase } from './agent-lifecycle';
import { AgentSession } from './agent-session';
import { AgentEventEmitter as Emitter } from './agent-events';
import { BudgetTracker } from './agent-budget';
import {
  RunAbortRegistry,
  startAbortPoller,
  type RunAbortHandle,
} from './agent-abort';
import { createPiStreamFn, toPiModel } from './pi-stream';
import {
  contextCharBudget,
  fitPiTranscript,
  toPiHistory,
} from '../agent/agent-context';
import {
  EMPTY_RESPONSE_FALLBACK,
  extractAssistantText,
  lastAssistantText,
  normalizeAgentError,
} from '../agent/agent-response';
import type { ToolContext } from '../types/tool';
import type { ModelUsage } from '../types/provider';

const FINALIZATION_PROMPT = `[FINALIZATION PHASE]
The execution budget is nearly exhausted. Tools have been disabled for this final turn.
Do not call tools. Using only the information already gathered, give the user the most useful complete final answer now.
Include: what was completed, concrete ids/links/draft references, any uncertainty or failures, and the next step the user should take (especially any pending human approval). Never claim an action succeeded without a tool result.`;

function safeResultText(value: unknown, maxChars = 12_000): string {
  if (typeof value === 'string') return value.slice(0, maxChars);
  if (value && typeof value === 'object') {
    const candidate = value as { content?: unknown; details?: unknown };
    if (Array.isArray(candidate.content)) {
      const text = candidate.content
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part && typeof part === 'object' && 'text' in part) {
            return String((part as { text?: unknown }).text ?? '');
          }
          return '';
        })
        .join('');
      if (text) return text.slice(0, maxChars);
    }
    try {
      return JSON.stringify(candidate.details ?? value).slice(0, maxChars);
    } catch {
      return String(value).slice(0, maxChars);
    }
  }
  return value === undefined || value === null ? '' : String(value).slice(0, maxChars);
}

function resultDetails(value: unknown): unknown {
  if (!value || typeof value !== 'object') return undefined;
  const details = (value as { details?: unknown }).details;
  if (details === undefined) return undefined;
  try {
    const serialized = JSON.stringify(details);
    return serialized.length > 20_000 ? { truncated: true, preview: serialized.slice(0, 20_000) } : details;
  } catch {
    return undefined;
  }
}

function isAssistant(message: AgentMessage): message is AssistantMessage {
  return (message as { role?: string }).role === 'assistant';
}

/**
 * Server-side agent runtime around pi-agent-core.
 *
 * It owns the tool loop, lifecycle and budget enforcement, but receives D1
 * persistence, service ports, tools and model calls as injected dependencies.
 * No browser or D1 handle is imported here.
 */
export class AgentRuntime {
  constructor(private readonly deps: AgentRuntimeDeps) {}

  async execute(input: AgentRunOptions & {
    events?: AgentEventEmitter;
    toolContext: Omit<ToolContext, 'toolCallId' | 'signal' | 'onProgress'>;
    maxContextChars?: number;
  }): Promise<AgentRunResult> {
    const { deps } = this;
    const events = input.events ?? new Emitter(input.runId);
    const budget = new BudgetTracker(input.mode);
    const lifecycle = new AgentLifecycle();
    const session = new AgentSession({
      runId: input.runId,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      userId: input.toolContext.actor.id,
      mode: input.mode,
      providerId: input.providerId,
      modelId: input.model.id,
      lifecycle,
      budget,
      events,
    });
    const resolved = deps.resolvedModel;
    const piModel = toPiModel(resolved);
    const streamFn = createPiStreamFn(deps.gateway, resolved);
    const abortRegistry = deps.abortRegistry ?? new RunAbortRegistry();
    const handle: RunAbortHandle = abortRegistry.register(input.runId, input.signal);
    const stopPoller = startAbortPoller({
      runId: input.runId,
      port: deps.persistence,
      onAbort: (reason) => handle.abort(reason),
    });

    let piAgent: Agent | undefined;
    let cleanupAgentEvents: (() => void) | undefined;
    let finalizationPromptInjected = false;
    let pendingApprovalId: string | undefined;
    let pauseForApproval = false;
    let assistantErrorMessage: string | undefined;
    let abortedByMessage = false;
    let caughtError: unknown;
    let lastUsage: AgentUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 0,
    };
    let finalStatus: AgentRunResult['status'] = 'error';
    let finalContent = '';
    let finalError: AgentRunResult['error'];
    let lifecycleTerminated = false;

    const safeLifecycle = (to: AgentLifecyclePhase): void => {
      if (lifecycle.isTerminal || lifecycle.state === to) return;
      if (lifecycle.canTransition(to)) {
        try {
          lifecycle.transition(to);
        } catch {
          // Lifecycle telemetry must not break the run. Invalid transitions are
          // ignored at runtime; unit tests still assert the strict state table.
        }
      }
    };
    const terminateLifecycle = (to: 'finish' | 'abort' | 'error'): void => {
      if (lifecycleTerminated) return;
      lifecycleTerminated = true;
      safeLifecycle(to);
    };

    const finishAborted = async (reason?: string): Promise<AgentRunResult> => {
      finalStatus = 'aborted';
      finalContent = lastAssistantText(piAgent?.state.messages ?? []) || session.content;
      terminateLifecycle('abort');
      session.complete('aborted');
      await events.emit({ type: 'agent_aborted', payload: reason ? { reason } : {} });
      await safeFinishRun({
        runId: input.runId,
        status: 'aborted',
        finishedAt: Date.now(),
        usage: budget.currentUsage,
        turns: budget.currentTurns,
        toolCalls: budget.currentToolCalls,
        ...(reason ? { errorMessage: reason } : {}),
        finalizeReason: 'aborted',
      });
      return buildResult();
    };

    const buildResult = (): AgentRunResult => ({
      runId: input.runId,
      status: finalStatus,
      content: finalContent,
      usage: lastUsage,
      turns: budget.currentTurns,
      toolCalls: budget.currentToolCalls,
      aborted: finalStatus === 'aborted',
      ...(finalError ? { error: finalError } : {}),
      ...(budget.currentFinalizeReason ? { finalizeReason: budget.currentFinalizeReason } : {}),
      ...(pendingApprovalId ? { approvalId: pendingApprovalId } : {}),
      model: resolved.model.id,
      provider: resolved.provider.id,
    });

    async function safeFinishRun(args: Parameters<NonNullable<AgentRuntimeDeps['persistence']>['finishRun']>[0]): Promise<void> {
      if (!deps.persistence) return;
      try {
        await deps.persistence.finishRun(args);
      } catch (error) {
        console.error('[ai-runtime] failed to persist run completion', {
          runId: args.runId,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    try {
      session.start();
      await deps.persistence?.markRunning({ runId: input.runId, startedAt: Date.now() });

      lifecycle.start();
      lifecycle.transition('prompt');
      await events.emit({
        type: 'agent_start',
        payload: {
          mode: input.mode,
          providerId: resolved.provider.id,
          modelId: resolved.model.id,
          ...(input.conversationId ? { conversationId: input.conversationId } : {}),
        },
      });

      const toolContext: ToolContext = {
        ...input.toolContext,
        runId: input.runId,
        ...(input.conversationId ? { conversationId: input.conversationId } : {}),
        ...(input.approvalId ? { approvalId: input.approvalId } : {}),
        permission: input.toolContext.permission,
      };
      const allowedTools = deps.toolRegistry
        .list()
        .filter((tool) => (toolContext.permission === 'read' ? tool.risk === 'read' : true));
      const piTools = deps.toolExecutor.toPiTools(allowedTools, toolContext);
      const contextChars = contextCharBudget(
        resolved,
        input.maxContextChars ?? budget.budget.maxContextChars,
      );

      if (handle.signal.aborted) return await finishAborted('aborted_before_start');

      piAgent = new Agent({
        initialState: {
          systemPrompt: input.systemPrompt,
          model: piModel,
          messages: toPiHistory(input.history, resolved),
          tools: piTools,
        },
        streamFn,
        sessionId: input.conversationId ?? input.runId,
        // The tool bridge marks read-only tools as parallel and writes as
        // sequential, so independent data gathering no longer waits in line.
        toolExecution: 'parallel',
        identity: { attribution: null },
        transformContext: async (messages) => fitPiTranscript(messages, contextChars).messages,
        prepareRequest: (request) => {
          if (budget.isFinalizing && (request.context.tools?.length ?? 0) > 0) {
            return { context: { ...request.context, tools: [] } };
          }
          return undefined;
        },
        prepareNextTurn: () => {
          if (!budget.isFinalizing || finalizationPromptInjected) return undefined;
          finalizationPromptInjected = true;
          return {
            messages: [
              {
                role: 'system',
                content: FINALIZATION_PROMPT,
                timestamp: Date.now(),
              } as AgentMessage,
            ],
          };
        },
        beforeToolCall: async ({ toolCall, args }): Promise<BeforeToolCallResult | undefined> => {
          if (handle.signal.aborted) return { block: true, reason: 'Run was aborted.' };
          if (pauseForApproval) {
            return {
              block: true,
              reason:
                'A high-risk tool call in this turn is awaiting explicit user approval. Stop and tell the user what needs approval.',
            };
          }
          const budgetDecision = budget.canCallTool();
          if (!budgetDecision.allowed) {
            return { block: true, reason: budgetDecision.message ?? 'Tool budget exhausted.' };
          }
          const callCtx: ToolContext = {
            ...toolContext,
            toolCallId: toolCall.id,
            signal: handle.signal,
          };
          try {
            const pluginReason = await deps.pluginRegistry.runBeforeToolCall(callCtx, toolCall.name);
            if (pluginReason) return { block: true, reason: pluginReason };
          } catch (error) {
            return {
              block: true,
              reason: `Plugin beforeToolCall hook failed: ${(error as Error).message}`,
            };
          }
          let decision;
          try {
            decision = await deps.toolGuard.check({
              toolName: toolCall.name,
              args,
              ctx: callCtx,
              requestApproval: true,
            });
          } catch (error) {
            return {
              block: true,
              reason: `Tool guard failed: ${(error as Error).message}`,
            };
          }
          if (!decision.allowed) {
            if (decision.approvalId) {
              pendingApprovalId = decision.approvalId;
              pauseForApproval = true;
              await events.emit({
                type: 'approval_required',
                payload: {
                  approvalId: decision.approvalId,
                  toolCallId: toolCall.id,
                  toolName: toolCall.name,
                  args,
                  reason: decision.reason,
                },
              });
            }
            return { block: true, reason: decision.reason };
          }
          budget.recordToolCall();
          return undefined;
        },
        finishTurn: (async (turn) => {
          const wasFinalizing = budget.isFinalizing;
          const hadToolsThisTurn = budget.currentTurnToolCalls > 0;
          budget.recordTurn();
          if (handle.signal.aborted) return { action: 'end' };
          if (pauseForApproval) return { action: 'end' };
          if (wasFinalizing) return { action: 'end' };
          const need = budget.needsFinalization();
          if (need.needed) {
            budget.beginFinalization(need.reason ?? 'finalize_turn');
            const text = extractAssistantText(turn.message as AssistantMessage);
            if (!hadToolsThisTurn && text.trim()) return { action: 'end' };
            return { action: 'continue' };
          }
          return undefined;
        }) satisfies FinishTurn,
      });

      const onAbort = () => piAgent?.abort();
      if (handle.signal.aborted) onAbort();
      else handle.signal.addEventListener('abort', onAbort, { once: true });
      cleanupAgentEvents = () => handle.signal.removeEventListener('abort', onAbort);

      piAgent.subscribe(async (event) => {
        switch (event.type) {
          case 'message_start': {
            if (event.message.role === 'assistant') safeLifecycle('streaming');
            break;
          }
          case 'message_update': {
            if (event.assistantMessageEvent.type === 'text_delta') {
              await events.emit({
                type: 'assistant_delta',
                payload: { delta: event.assistantMessageEvent.delta },
              });
            }
            break;
          }
          case 'message_end': {
            if (!isAssistant(event.message)) break;
            const message = event.message;
            const text = extractAssistantText(message);
            if (text.trim()) {
              session.setAssistantText(text);
              await events.emit({ type: 'assistant_message', payload: { content: text } });
            }
            if (message.stopReason === 'error' && message.errorMessage) {
              assistantErrorMessage = message.errorMessage;
            }
            if (message.stopReason === 'aborted') abortedByMessage = true;
            if (message.usage) {
              const usageLite: ModelUsage = {
                inputTokens: message.usage.input ?? 0,
                outputTokens: message.usage.output ?? 0,
                cacheReadTokens: message.usage.cacheRead ?? 0,
                totalTokens:
                  message.usage.totalTokens ??
                  (message.usage.input ?? 0) + (message.usage.output ?? 0),
                ...(message.usage.reasoning !== undefined
                  ? { reasoningTokens: message.usage.reasoning }
                  : {}),
              };
              budget.addUsage(usageLite);
              lastUsage = {
                ...budget.currentUsage,
                cacheWriteTokens: message.usage.cacheWrite ?? 0,
              };
              await events.emit({ type: 'usage_update', payload: { usage: budget.currentUsage } });
            }
            break;
          }
          case 'tool_execution_start': {
            safeLifecycle('tool_execution');
            const startedAt = Date.now();
            const tool = deps.toolRegistry.get(event.toolName);
            session.beginTool({
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              status: 'running',
              startedAt,
              input: event.args,
            });
            await events.emit({
              type: 'tool_start',
              payload: { toolCallId: event.toolCallId, toolName: event.toolName, args: event.args },
            });
            if (deps.persistence?.recordToolCall) {
              try {
                await deps.persistence.recordToolCall({
                  runId: input.runId,
                  toolCallId: event.toolCallId,
                  toolName: event.toolName,
                  pluginId: tool?.pluginId ?? 'unknown',
                  args: event.args,
                  risk: tool?.risk ?? 'read',
                  status: 'running',
                  startedAt,
                });
              } catch (error) {
                console.error('[ai-runtime] failed to persist tool start', {
                  toolName: event.toolName,
                  message: (error as Error).message,
                });
              }
            }
            break;
          }
          case 'tool_execution_update': {
            const partial = event.partialResult as { content?: unknown } | undefined;
            const text = safeResultText(partial, 4_000);
            await events.emit({
              type: 'tool_progress',
              payload: {
                toolCallId: event.toolCallId,
                toolName: event.toolName,
                message: text || 'Tool is running…',
                ...(resultDetails(partial) !== undefined ? { data: resultDetails(partial) } : {}),
              },
            });
            break;
          }
          case 'tool_execution_end': {
            const endTime = Date.now();
            const definition = deps.toolRegistry.get(event.toolName);
            const text = safeResultText(event.result, 8_000);
            const details = resultDetails(event.result);
            const toolCtx: ToolContext = {
              ...toolContext,
              toolCallId: event.toolCallId,
              signal: handle.signal,
            };
            try {
              await deps.pluginRegistry.runAfterToolCall(toolCtx, event.toolName, !event.isError);
            } catch (error) {
              console.error('[ai-runtime] plugin afterToolCall failed', {
                toolName: event.toolName,
                message: (error as Error).message,
              });
            }
            session.finishTool(event.toolCallId, {
              status: event.isError ? 'failed' : 'succeeded',
              ...(details !== undefined ? { result: details } : {}),
              ...(event.isError ? { error: text } : {}),
              finishedAt: endTime,
            });
            await events.emit({
              type: 'tool_result',
              payload: {
                toolCallId: event.toolCallId,
                toolName: event.toolName,
                isError: event.isError,
                ...(text ? { result: { text, ...(details !== undefined ? { details } : {}) } } : {}),
                ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
              },
            });
            if (deps.persistence?.finishToolCall) {
              try {
                await deps.persistence.finishToolCall({
                  runId: input.runId,
                  toolCallId: event.toolCallId,
                  status: event.isError ? 'failed' : 'succeeded',
                  ...(details !== undefined ? { result: details } : {}),
                  ...(event.isError ? { errorMessage: text.slice(0, 2_000) } : {}),
                  durationMs: event.durationMs ?? 0,
                  finishedAt: endTime,
                });
              } catch (error) {
                console.error('[ai-runtime] failed to persist tool completion', {
                  toolName: event.toolName,
                  message: (error as Error).message,
                });
              }
            }
            if (!definition) {
              console.warn('[ai-runtime] tool execution completed for unregistered tool', {
                toolName: event.toolName,
              });
            }
            break;
          }
          case 'turn_end': {
            safeLifecycle('prepare_next_turn');
            break;
          }
          default:
            break;
        }
      });

      try {
        const promptPromise = piAgent.prompt(input.userMessage);
        if (handle.signal.aborted) piAgent.abort();
        await promptPromise;
        await piAgent.waitForIdle();
      } catch (error) {
        caughtError = error;
      }

      if (assistantErrorMessage) {
        finalError = {
          code: 'PROVIDER_ERROR',
          message: assistantErrorMessage,
        };
      } else if (caughtError) {
        const normalized = normalizeAgentError(caughtError);
        if (normalized.aborted) abortedByMessage = true;
        else finalError = {
          code: normalized.code,
          message: normalized.message,
          ...(normalized.retryable !== undefined ? { retryable: normalized.retryable } : {}),
        };
      } else if (piAgent.state.errorMessage) {
        finalError = { code: 'PROVIDER_ERROR', message: piAgent.state.errorMessage };
      }

      const wasAborted = handle.signal.aborted || abortedByMessage;
      finalContent = lastAssistantText(piAgent.state.messages) || session.content;
      finalStatus = wasAborted
        ? 'aborted'
        : finalError
          ? 'error'
          : pendingApprovalId
            ? 'awaiting_approval'
            : 'completed';

      if (finalStatus === 'awaiting_approval' && !finalContent.trim()) {
        finalContent =
          'A high-risk action requires your explicit approval. Review the pending approval, confirm it, then continue the conversation to execute the exact approved operation.';
      }
      if (finalStatus === 'completed' && !finalContent.trim()) {
        finalContent = EMPTY_RESPONSE_FALLBACK;
        if (!budget.currentFinalizeReason) {
          finalError = { code: 'EMPTY_RESPONSE', message: 'Model returned no text.' };
          finalStatus = 'error';
        }
      }
      if (finalStatus === 'error') {
        finalError = finalError ?? { code: 'AGENT_ERROR', message: 'Agent run failed.' };
      }
      if (finalStatus === 'aborted') finalError = undefined;

      lastUsage = {
        ...budget.currentUsage,
        cacheWriteTokens: lastUsage.cacheWriteTokens,
      };
      session.setAssistantText(finalContent);
      session.complete(finalStatus);

      if (wasAborted) {
        terminateLifecycle('abort');
        await events.emit({
          type: 'agent_aborted',
          payload: { reason: String(handle.signal.reason ?? 'aborted') },
        });
      } else if (finalStatus === 'error') {
        terminateLifecycle('error');
        await events.emit({
          type: 'agent_error',
          payload: {
            code: finalError?.code ?? 'AGENT_ERROR',
            message: finalError?.message ?? 'Agent run failed.',
            ...(finalError?.retryable !== undefined ? { retryable: finalError.retryable } : {}),
          },
        });
      } else {
        terminateLifecycle('finish');
        await events.emit({
          type: 'agent_complete',
          payload: {
            status:
              pendingApprovalId
                ? 'awaiting_approval'
                : budget.hardLimitReason()
                  ? 'budget_exhausted'
                  : 'completed',
            content: finalContent,
            usage: budget.currentUsage,
            turns: budget.currentTurns,
            toolCalls: budget.currentToolCalls,
            ...(pendingApprovalId ? { draftId: pendingApprovalId } : {}),
            ...(budget.currentFinalizeReason ? { reason: budget.currentFinalizeReason } : {}),
          },
        });
      }

      await safeFinishRun({
        runId: input.runId,
        status: finalStatus,
        finishedAt: Date.now(),
        usage: budget.currentUsage,
        turns: budget.currentTurns,
        toolCalls: budget.currentToolCalls,
        ...(finalError ? { errorMessage: finalError.message } : {}),
        ...(pendingApprovalId ? { approvalId: pendingApprovalId } : {}),
        ...(budget.currentFinalizeReason ? { finalizeReason: budget.currentFinalizeReason } : {}),
      });
      return buildResult();
    } catch (error) {
      const normalized = normalizeAgentError(error);
      if (normalized.aborted || handle.signal.aborted) {
        if (finalContent === '') finalContent = session.content;
        finalStatus = 'aborted';
        terminateLifecycle('abort');
        await events.emit({ type: 'agent_aborted', payload: { reason: normalized.message } });
        await safeFinishRun({
          runId: input.runId,
          status: 'aborted',
          finishedAt: Date.now(),
          usage: budget.currentUsage,
          turns: budget.currentTurns,
          toolCalls: budget.currentToolCalls,
          finalizeReason: 'aborted',
        });
      } else {
        finalStatus = 'error';
        finalError = {
          code: normalized.code,
          message: normalized.message,
          ...(normalized.retryable !== undefined ? { retryable: normalized.retryable } : {}),
        };
        terminateLifecycle('error');
        await events.emit({
          type: 'agent_error',
          payload: {
            code: finalError.code,
            message: finalError.message,
            ...(finalError.retryable !== undefined ? { retryable: finalError.retryable } : {}),
          },
        });
        await safeFinishRun({
          runId: input.runId,
          status: 'error',
          finishedAt: Date.now(),
          usage: budget.currentUsage,
          turns: budget.currentTurns,
          toolCalls: budget.currentToolCalls,
          errorMessage: finalError.message,
        });
      }
      lastUsage = {
        ...budget.currentUsage,
        cacheWriteTokens: lastUsage.cacheWriteTokens,
      };
      return buildResult();
    } finally {
      stopPoller();
      cleanupAgentEvents?.();
      try {
        handle.dispose();
      } catch {
        // already disposed
      }
    }
  }
}

export { AgentEventQueue, BudgetTracker, AgentLifecycle };
export type { AgentEventEmitter };
