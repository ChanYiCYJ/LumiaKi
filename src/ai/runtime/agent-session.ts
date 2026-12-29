import type { AgentMode, AgentRunStatus, AgentUsage } from '../types/agent';
import type { ModelUsage } from '../types/provider';
import type { AgentLifecycle } from './agent-lifecycle';
import type { BudgetTracker } from './agent-budget';
import type { AgentEventEmitter } from './agent-events';

export interface AgentSessionInit {
  runId: string;
  conversationId?: string;
  userId: string;
  mode: AgentMode;
  providerId: string;
  modelId: string;
  lifecycle: AgentLifecycle;
  budget: BudgetTracker;
  events: AgentEventEmitter;
}

export interface SessionToolRecord {
  toolCallId: string;
  toolName: string;
  status: 'running' | 'succeeded' | 'failed' | 'blocked';
  startedAt: number;
  finishedAt?: number;
  input?: unknown;
  result?: unknown;
  error?: string;
}

/**
 * Purely in-memory session bookkeeping. Persistence is injected separately via
 * RunPersistencePort so the AI Core never holds a D1 handle.
 */
export class AgentSession {
  readonly runId: string;
  readonly conversationId?: string;
  readonly userId: string;
  readonly mode: AgentMode;
  readonly providerId: string;
  readonly modelId: string;
  readonly lifecycle: AgentLifecycle;
  readonly budget: BudgetTracker;
  readonly events: AgentEventEmitter;
  private status: AgentRunStatus = 'queued';
  private startedAt = 0;
  private finishedAt?: number;
  private assistantText = '';
  private readonly tools = new Map<string, SessionToolRecord>();

  constructor(init: AgentSessionInit) {
    this.runId = init.runId;
    this.conversationId = init.conversationId;
    this.userId = init.userId;
    this.mode = init.mode;
    this.providerId = init.providerId;
    this.modelId = init.modelId;
    this.lifecycle = init.lifecycle;
    this.budget = init.budget;
    this.events = init.events;
  }

  start(at = Date.now()): void {
    this.startedAt = at;
    this.status = 'running';
  }

  get currentStatus(): AgentRunStatus {
    return this.status;
  }

  get elapsedMs(): number {
    return (this.finishedAt ?? Date.now()) - this.startedAt;
  }

  get content(): string {
    return this.assistantText;
  }

  setAssistantText(text: string): void {
    this.assistantText = text;
  }

  beginTool(input: SessionToolRecord): void {
    this.tools.set(input.toolCallId, { ...input });
  }

  finishTool(
    toolCallId: string,
    update: Pick<SessionToolRecord, 'status' | 'result' | 'error' | 'finishedAt'>,
  ): void {
    const existing = this.tools.get(toolCallId);
    if (!existing) return;
    this.tools.set(toolCallId, { ...existing, ...update });
  }

  toolRecords(): SessionToolRecord[] {
    return [...this.tools.values()];
  }

  complete(status: Exclude<AgentRunStatus, 'queued' | 'running'>, at = Date.now()): void {
    this.status = status;
    this.finishedAt = at;
  }

  usage(): AgentUsage {
    const usage: ModelUsage = this.budget.currentUsage;
    return {
      ...usage,
      cacheWriteTokens: 0,
    };
  }
}
