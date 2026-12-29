import type { ModelConfig, ModelSelection, ModelUsage } from './provider';

export const AGENT_MODES = ['fast', 'auto', 'deep'] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

export type AgentPermission = 'read' | 'write';

export interface AgentBudget {
  mode: AgentMode;
  maxTurns: number;
  maxToolCalls: number;
  maxTotalTokens: number;
  finalizeAtTurn: number;
  finalizeAtToolCalls: number;
  maxToolCallsPerTurn: number;
  maxContextChars: number;
}

export interface BudgetSnapshot {
  turns: number;
  toolCalls: number;
  usage: ModelUsage;
  finalizing: boolean;
  exhausted: boolean;
  reason?: string;
}

export interface AgentHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type AgentRunStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'aborted'
  | 'error'
  | 'awaiting_approval';

export interface AgentUsage extends ModelUsage {
  cacheWriteTokens: number;
}

export type AgentFinalizeReason =
  | 'budget_turns'
  | 'budget_tool_calls'
  | 'budget_tokens'
  | 'finalize_turn'
  | 'finalize_tool_calls'
  | 'empty_response'
  | 'model_complete'
  | 'aborted'
  | 'error';

export interface AgentRunResult {
  runId: string;
  status: AgentRunStatus;
  content: string;
  usage: AgentUsage;
  turns: number;
  toolCalls: number;
  aborted: boolean;
  error?: { code: string; message: string; retryable?: boolean };
  finalizeReason?: AgentFinalizeReason;
  approvalId?: string;
  model: string;
  provider: string;
}

export interface RunPersistencePort {
  markRunning(input: { runId: string; startedAt: number }): Promise<void>;
  finishRun(input: {
    runId: string;
    status: AgentRunStatus;
    finishedAt: number;
    usage: ModelUsage;
    turns: number;
    toolCalls: number;
    errorMessage?: string;
    finalizeReason?: AgentFinalizeReason;
    approvalId?: string;
  }): Promise<void>;
  isAbortRequested(runId: string): Promise<boolean>;
  recordToolCall?(input: {
    runId: string;
    toolCallId: string;
    toolName: string;
    pluginId: string;
    args: unknown;
    risk: string;
    status: 'running' | 'succeeded' | 'failed' | 'blocked';
    startedAt: number;
  }): Promise<void>;
  finishToolCall?(input: {
    runId: string;
    toolCallId: string;
    status: 'succeeded' | 'failed' | 'blocked';
    result?: unknown;
    errorMessage?: string;
    durationMs: number;
    finishedAt: number;
  }): Promise<void>;
}

export interface AgentRunOptions {
  runId: string;
  conversationId?: string;
  mode: AgentMode;
  model: ModelConfig;
  providerId: string;
  providerName: string;
  systemPrompt: string;
  history: AgentHistoryMessage[];
  userMessage: string;
  permission: AgentPermission;
  approvalId?: string;
  signal?: AbortSignal;
  selection?: ModelSelection;
  persistence?: RunPersistencePort;
}
