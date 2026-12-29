import type { AgentMode, AgentPermission, AgentRunResult, RunPersistencePort } from '../types/agent';
import type { ModelSelection } from '../types/provider';
import type { ToolActor, ToolServices } from '../types/tool';
import type { AgentEventEmitter } from '../runtime/agent-events';
import { AgentRuntime } from '../runtime/agent-runtime';
import { RunAbortRegistry } from '../runtime/agent-abort';
import { AgentPlanner } from './agent-planner';
import { contextCharBudget } from './agent-context';
import { getAgentBudget } from '../runtime/agent-budget';
import {
  ContextManager,
  ConversationContext,
  ContentContext,
} from '../context';
import type { ContextManagerOptions, PrepareContextInput } from '../context/context-manager';
import type { AgentRuntimeDeps } from './agent-factory-types';
import type { ToolRegistry } from '../tools/tool-registry';
import type { ToolExecutor } from '../tools/tool-executor';
import type { ToolGuard } from '../tools/tool-guard';
import type { PluginRegistry } from '../plugins/plugin-registry';
import type { ModelGateway } from '../providers/model-gateway';
import type { PromptRegistry } from '../prompts/prompt-registry';
import type { SiteContextData } from '../context/site-context';

export interface AgentExecutorDeps {
  gateway: ModelGateway;
  selection?: ModelSelection;
  prompts: PromptRegistry;
  conversations?: ConversationContext;
  content?: ContentContext;
  site?: () => Promise<SiteContextData | null>;
  toolRegistry: ToolRegistry;
  toolExecutor: ToolExecutor;
  toolGuard: ToolGuard;
  pluginRegistry: PluginRegistry;
  services: ToolServices;
  planner?: AgentPlanner;
  persistence?: RunPersistencePort;
  abortRegistry?: RunAbortRegistry;
  maxContextChars?: number;
}

export interface RunAgentRequest {
  runId: string;
  conversationId?: string;
  userMessage: string;
  mode: AgentMode;
  permission: AgentPermission;
  actor: ToolActor;
  requestId: string;
  postId?: string;
  pageId?: string;
  scopePageId?: string;
  extraSystemPrompt?: string;
  approvalId?: string;
  signal?: AbortSignal;
  /** Override for tests/embedding; normally loaded from the conversation. */
  history?: PrepareContextInput['history'];
  events?: AgentEventEmitter;
}

/**
 * Application-facing orchestration layer: plan → load & compress context →
 * build dynamic system prompt → run pi runtime. The HTTP route only prepares
 * auth, input validation and persistence; it does not know pi internals.
 */
export class AgentExecutor {
  private readonly planner: AgentPlanner;
  private readonly contextManager: ContextManager;
  private readonly abortRegistry: RunAbortRegistry;
  readonly runtime: AgentRuntime;

  constructor(private readonly deps: AgentExecutorDeps) {
    this.planner = deps.planner ?? new AgentPlanner();
    this.abortRegistry = deps.abortRegistry ?? new RunAbortRegistry();
    const contextOptions: ContextManagerOptions = {
      prompts: deps.prompts,
      ...(deps.conversations ? { conversations: deps.conversations } : {}),
      ...(deps.content ? { content: deps.content } : {}),
      ...(deps.site ? { site: deps.site } : {}),
    };
    this.contextManager = new ContextManager(contextOptions);
    const runtimeDeps: AgentRuntimeDeps = {
      gateway: deps.gateway,
      resolvedModel: deps.gateway.resolveModel(deps.selection),
      toolRegistry: deps.toolRegistry,
      toolExecutor: deps.toolExecutor,
      toolGuard: deps.toolGuard,
      pluginRegistry: deps.pluginRegistry,
      ...(deps.persistence ? { persistence: deps.persistence } : {}),
      abortRegistry: this.abortRegistry,
    };
    this.runtime = new AgentRuntime(runtimeDeps);
  }

  getAbortRegistry(): RunAbortRegistry {
    return this.abortRegistry;
  }

  async run(request: RunAgentRequest): Promise<AgentRunResult> {
    const resolved = this.deps.gateway.resolveModel(this.deps.selection);
    const plan = this.planner.plan({
      mode: request.mode,
      permission: request.permission,
      userMessage: request.userMessage,
    });
    const allowedTools = this.deps.toolRegistry
      .list()
      .filter((tool) => (request.permission === 'read' ? tool.risk === 'read' : true))
      .map((tool) => tool.name);
    const maxChars = contextCharBudget(
      resolved,
      this.deps.maxContextChars ?? getAgentBudget(request.mode).maxContextChars,
    );
    const prepared = await this.contextManager.prepare({
      mode: request.mode,
      permission: request.permission,
      userMessage: request.userMessage,
      ...(request.conversationId ? { conversationId: request.conversationId } : {}),
      ...(request.postId ? { postId: request.postId } : {}),
      ...(request.pageId ? { pageId: request.pageId } : {}),
      toolNames: allowedTools,
      pluginPromptLines: this.deps.pluginRegistry.promptLines(),
      pluginSections: this.deps.pluginRegistry.systemSections().map((section) => ({
        id: section.id,
        title: section.title,
        content: section.content,
      })),
      planHint: plan.planHint,
      maxChars,
      ...(request.history ? { history: request.history } : {}),
    });

    const systemPrompt = request.extraSystemPrompt
      ? `${prepared.systemPrompt}\n\n${request.extraSystemPrompt}`
      : prepared.systemPrompt;
    return this.runtime.execute({
      runId: request.runId,
      ...(request.conversationId ? { conversationId: request.conversationId } : {}),
      mode: request.mode,
      model: resolved.model,
      providerId: resolved.provider.id,
      providerName: resolved.provider.name,
      systemPrompt,
      history: prepared.history,
      userMessage: request.userMessage,
      permission: request.permission,
      ...(request.approvalId ? { approvalId: request.approvalId } : {}),
      ...(request.signal ? { signal: request.signal } : {}),
      ...(request.events ? { events: request.events } : {}),
      maxContextChars: maxChars,
      toolContext: {
        actor: request.actor,
        requestId: request.requestId,
        runId: request.runId,
        ...(request.conversationId ? { conversationId: request.conversationId } : {}),
        ...(request.scopePageId ? { scopePageId: request.scopePageId } : {}),
        permission: request.permission,
        ...(request.approvalId ? { approvalId: request.approvalId } : {}),
        services: this.deps.services,
      },
    });
  }
}
