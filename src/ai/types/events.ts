import type { ModelUsage } from './provider';

export const AGENT_EVENT_TYPES = [
  'agent_start',
  'assistant_delta',
  'assistant_message',
  'tool_start',
  'tool_progress',
  'tool_result',
  'usage_update',
  'approval_required',
  'generation_preview',
  'agent_complete',
  'agent_error',
  'agent_aborted',
] as const;

export type AgentEventType = (typeof AGENT_EVENT_TYPES)[number];

export interface AgentEventBase<TType extends AgentEventType, TPayload> {
  type: TType;
  runId: string;
  sequence: number;
  timestamp: number;
  payload: TPayload;
}

export type AgentStartPayload = {
  mode: 'fast' | 'auto' | 'deep';
  providerId: string;
  modelId: string;
  conversationId?: string;
};

export type AssistantDeltaPayload = { delta: string };
export type AssistantMessagePayload = { content: string };

export type ToolStartPayload = {
  toolCallId: string;
  toolName: string;
  args: unknown;
};

export type ToolProgressPayload = {
  toolCallId: string;
  toolName: string;
  message: string;
  data?: unknown;
};

export type ToolResultPayload = {
  toolCallId: string;
  toolName: string;
  isError: boolean;
  result?: unknown;
  durationMs?: number;
};

export type UsageUpdatePayload = { usage: ModelUsage };

export type ApprovalRequiredPayload = {
  approvalId?: string;
  toolCallId: string;
  toolName: string;
  args: unknown;
  reason: string;
};

export type GenerationPreviewPayload = {
  kind: 'article' | 'page' | 'site-config' | 'document-edit';
  draftId?: string;
  preview?: unknown;
  litexml?: string;
  streaming?: boolean;
  title?: string;
};

export type AgentCompletePayload = {
  status: 'completed' | 'awaiting_approval' | 'budget_exhausted';
  content: string;
  usage: ModelUsage;
  turns: number;
  toolCalls: number;
  draftId?: string;
  reason?: string;
};

export type AgentErrorPayload = {
  code: string;
  message: string;
  retryable?: boolean;
};

export type AgentAbortedPayload = { reason?: string };

export type AgentEvent =
  | AgentEventBase<'agent_start', AgentStartPayload>
  | AgentEventBase<'assistant_delta', AssistantDeltaPayload>
  | AgentEventBase<'assistant_message', AssistantMessagePayload>
  | AgentEventBase<'tool_start', ToolStartPayload>
  | AgentEventBase<'tool_progress', ToolProgressPayload>
  | AgentEventBase<'tool_result', ToolResultPayload>
  | AgentEventBase<'usage_update', UsageUpdatePayload>
  | AgentEventBase<'approval_required', ApprovalRequiredPayload>
  | AgentEventBase<'generation_preview', GenerationPreviewPayload>
  | AgentEventBase<'agent_complete', AgentCompletePayload>
  | AgentEventBase<'agent_error', AgentErrorPayload>
  | AgentEventBase<'agent_aborted', AgentAbortedPayload>;

export type AgentEventInput = {
  [K in AgentEvent['type']]: Omit<Extract<AgentEvent, { type: K }>, 'runId' | 'sequence' | 'timestamp'>;
}[AgentEvent['type']];
