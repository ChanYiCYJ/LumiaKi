import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { getCurrentSystemPrompt, getCurrentTools } from '@earendil-works/pi-ai/utils/transcript';
import type {
  Api,
  AssistantMessage,
  AssistantMessageEventStream,
  Message,
  Model,
  StopReason,
  ToolCall,
  Usage,
} from '@earendil-works/pi-ai';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import type { ModelGateway } from '../providers/model-gateway';
import type {
  ChatCompletionMessage,
  ModelToolCall,
  ResolvedModel,
} from '../types/provider';
import { AiAbortError, AiCoreError } from '../providers/provider-interface';

export function emptyPiUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

/**
 * Builds the pi-ai model descriptor for an admin-configured OpenAI-compatible
 * endpoint. The actual HTTP call still goes through Lumiaki's ModelGateway.
 */
export function toPiModel(resolved: ResolvedModel): Model<Api> {
  const supportsReasoning = /reasoner|o1|o3|o4|thinking|r1|qwq/i.test(resolved.model.id);
  return {
    id: resolved.model.id,
    name: resolved.model.label,
    api: 'openai-completions',
    provider: resolved.provider.id,
    baseUrl: resolved.provider.baseUrl,
    reasoning: supportsReasoning,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: resolved.model.contextWindow,
    maxTokens: resolved.model.maxOutputTokens,
    compat: {
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      supportsStore: false,
    },
  } as Model<Api>;
}

function contentToText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object' && 'text' in part) {
        return String((part as { text?: unknown }).text ?? '');
      }
      return '';
    })
    .join('');
}

export function transcriptToChatMessages(
  transcript: Message[],
): { systemPrompt: string; messages: ChatCompletionMessage[] } {
  const systemPrompt = getCurrentSystemPrompt(transcript);
  const messages: ChatCompletionMessage[] = [];
  for (const message of transcript) {
    if (message.role === 'system') continue;
    if (message.role === 'user') {
      messages.push({ role: 'user', content: contentToText(message.content) });
      continue;
    }
    if (message.role === 'assistant') {
      const toolCalls: ModelToolCall[] = [];
      let text = '';
      for (const block of message.content) {
        if (block.type === 'text') text += block.text;
        else if (block.type === 'toolCall') {
          toolCalls.push({
            id: block.id,
            name: block.name,
            arguments: JSON.stringify(block.arguments ?? {}),
          });
        }
      }
      messages.push({
        role: 'assistant',
        content: text || (toolCalls.length ? '' : null),
        ...(toolCalls.length ? { toolCalls } : {}),
      });
      continue;
    }
    if (message.role === 'toolResult') {
      messages.push({
        role: 'tool',
        toolCallId: message.toolCallId,
        content: contentToText(message.content),
        name: message.toolName,
      });
    }
  }
  return { systemPrompt, messages };
}

function toGatewayTools(transcript: Message[]) {
  return getCurrentTools(transcript).map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters as Record<string, unknown>,
  }));
}

function safeJsonObject(raw: string): { value: Record<string, unknown>; error?: string } {
  try {
    const parsed = JSON.parse(raw || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { value: parsed as Record<string, unknown> };
    }
    return { value: {}, error: 'Tool arguments must be a JSON object' };
  } catch (error) {
    return { value: {}, error: `Invalid JSON tool arguments: ${(error as Error).message}` };
  }
}

function makeErrorAssistant(
  model: Model<Api>,
  reason: 'aborted' | 'error',
  message: string,
  partial: AssistantMessage,
): AssistantMessage {
  return {
    ...partial,
    stopReason: reason,
    errorMessage:
      reason === 'aborted' && !message
        ? 'Request was aborted'
        : message || 'Provider request failed',
  };
}

/**
 * Adapter from Lumiaki's ModelGateway events to pi-ai's AssistantMessageEventStream.
 * This keeps pi-agent-core's internal event shapes inside the runtime and lets
 * the OpenAI-compatible protocol be implemented exactly once.
 */
export function createPiStreamFn(gateway: ModelGateway, resolved: ResolvedModel): StreamFn {
  const piModel = toPiModel(resolved);

  return (model, context, options) => {
    const stream: AssistantMessageEventStream = createAssistantMessageEventStream();
    const partial: AssistantMessage = {
      role: 'assistant',
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: emptyPiUsage(),
      stopReason: 'pending',
      timestamp: Date.now(),
    };
    void pumpStream({
      gateway,
      resolved,
      model: piModel,
      contextMessages: context.messages,
      signal: options?.signal,
      stream,
      partial,
    });
    return stream;
  };
}

async function pumpStream(input: {
  gateway: ModelGateway;
  resolved: ResolvedModel;
  model: Model<Api>;
  contextMessages: Message[];
  signal?: AbortSignal;
  stream: AssistantMessageEventStream;
  partial: AssistantMessage;
}): Promise<void> {
  const { gateway, resolved, model, stream, partial, signal } = input;
  const emit = (event: Parameters<AssistantMessageEventStream['push']>[0]) => stream.push(event);
  emit({ type: 'start', partial });

  let textIndex: number | null = null;
  let thinkingIndex: number | null = null;
  let finishReason: string | null = null;
  const pendingToolCalls = new Map<
    number,
    { id: string; name: string; argumentsRaw: string }
  >();

  try {
    const transcript = input.contextMessages;
    const { systemPrompt, messages } = transcriptToChatMessages(transcript);
    const tools = toGatewayTools(transcript);
    const requestMessages: ChatCompletionMessage[] = [
      ...(systemPrompt ? [{ role: 'system' as const, content: systemPrompt }] : []),
      ...messages,
    ];

    for await (const event of gateway.streamResolved(resolved, {
      messages: requestMessages,
      ...(tools.length ? { tools } : {}),
      temperature: resolved.model.defaultTemperature,
      maxOutputTokens: resolved.model.maxOutputTokens,
      signal,
    })) {
      if (signal?.aborted) throw new AiAbortError();
      switch (event.type) {
        case 'text_delta': {
          if (textIndex === null) {
            partial.content.push({ type: 'text', text: '' });
            textIndex = partial.content.length - 1;
            emit({ type: 'text_start', contentIndex: textIndex, partial });
          }
          const block = partial.content[textIndex];
          if (block?.type === 'text') {
            block.text += event.text;
            emit({ type: 'text_delta', contentIndex: textIndex, delta: event.text, partial });
          }
          break;
        }
        case 'thinking_delta': {
          if (thinkingIndex === null) {
            partial.content.push({ type: 'thinking', thinking: '' });
            thinkingIndex = partial.content.length - 1;
            emit({ type: 'thinking_start', contentIndex: thinkingIndex, partial });
          }
          const block = partial.content[thinkingIndex];
          if (block?.type === 'thinking') {
            block.thinking += event.text;
            emit({
              type: 'thinking_delta',
              contentIndex: thinkingIndex,
              delta: event.text,
              partial,
            });
          }
          break;
        }
        case 'tool_call_delta': {
          const existing = pendingToolCalls.get(event.index) ?? {
            id: '',
            name: '',
            argumentsRaw: '',
          };
          if (event.id) existing.id = existing.id || event.id;
          if (event.name) existing.name = existing.name || event.name;
          existing.argumentsRaw += event.argumentsDelta;
          pendingToolCalls.set(event.index, existing);
          break;
        }
        case 'usage': {
          partial.usage = {
            input: event.usage.inputTokens,
            output: event.usage.outputTokens,
            cacheRead: event.usage.cacheReadTokens,
            cacheWrite: 0,
            totalTokens: event.usage.totalTokens,
            ...(event.usage.reasoningTokens !== undefined
              ? { reasoning: event.usage.reasoningTokens }
              : {}),
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          };
          break;
        }
        case 'finish': {
          finishReason = event.finishReason;
          break;
        }
        case 'done':
          break;
      }
    }

    if (textIndex !== null) {
      const block = partial.content[textIndex];
      if (block?.type === 'text') {
        emit({ type: 'text_end', contentIndex: textIndex, content: block.text, partial });
      }
    }
    if (thinkingIndex !== null) {
      const block = partial.content[thinkingIndex];
      if (block?.type === 'thinking') {
        emit({
          type: 'thinking_end',
          contentIndex: thinkingIndex,
          content: block.thinking,
          partial,
        });
      }
    }

    for (const index of [...pendingToolCalls.keys()].sort((a, b) => a - b)) {
      const pending = pendingToolCalls.get(index)!;
      if (!pending.name) continue;
      const parsed = safeJsonObject(pending.argumentsRaw);
      const toolCall: ToolCall = {
        type: 'toolCall',
        id: pending.id || `call_${crypto.randomUUID()}`,
        name: pending.name,
        arguments: parsed.value as ToolCall['arguments'],
        ...(parsed.error ? { argumentsError: parsed.error } : {}),
      };
      const contentIndex = partial.content.length;
      partial.content.push(toolCall);
      emit({ type: 'toolcall_start', contentIndex, partial });
      emit({
        type: 'toolcall_delta',
        contentIndex,
        delta: pending.argumentsRaw || '{}',
        partial,
      });
      emit({ type: 'toolcall_end', contentIndex, toolCall, partial });
    }

    const hasToolCalls = pendingToolCalls.size > 0;
    const stopReason: StopReason =
      finishReason === 'length'
        ? 'length'
        : hasToolCalls || finishReason === 'tool_calls' || finishReason === 'tool_use'
          ? 'toolUse'
          : 'stop';
    partial.stopReason = stopReason;
    // The done event only permits stop/length/toolUse/deferred.
    const doneReason = (
      stopReason === 'length' ? 'length' : stopReason === 'toolUse' ? 'toolUse' : 'stop'
    ) as 'stop' | 'length' | 'toolUse';
    emit({ type: 'done', reason: doneReason, message: partial });
    stream.end(partial);
  } catch (error) {
    const aborted =
      signal?.aborted ||
      error instanceof AiAbortError ||
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error instanceof Error && error.name === 'AbortError');
    const message =
      error instanceof AiCoreError
        ? error.message
        : error instanceof Error
          ? error.message
          : 'Provider request failed';
    const errorMessage = makeErrorAssistant(
      model,
      aborted ? 'aborted' : 'error',
      message,
      partial,
    );
    emit({
      type: 'error',
      reason: aborted ? 'aborted' : 'error',
      error: errorMessage,
    });
    stream.end(errorMessage);
  }
}
