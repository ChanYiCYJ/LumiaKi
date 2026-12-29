import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { AgentUsage } from '../types/agent';
import { AiAbortError, AiCoreError } from '../providers/provider-interface';
import { emptyPiUsage } from '../runtime/pi-stream';

export function extractAssistantText(message: AssistantMessage | AgentMessage | undefined): string {
  if (!message) return '';
  const role = (message as { role?: string }).role;
  if (role !== 'assistant') return '';
  const content = (message as AssistantMessage).content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('');
}

export function extractAssistantTexts(messages: readonly AgentMessage[]): string[] {
  return messages
    .filter((message) => message.role === 'assistant')
    .map((message) => extractAssistantText(message))
    .filter((text) => text.trim().length > 0);
}

export function lastAssistantText(messages: readonly AgentMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const text = extractAssistantText(messages[i]);
    if (text.trim()) return text;
  }
  return '';
}

export function usageFromAssistant(message: AssistantMessage): AgentUsage {
  const usage = message.usage ?? emptyPiUsage();
  return {
    inputTokens: usage.input ?? 0,
    outputTokens: usage.output ?? 0,
    cacheReadTokens: usage.cacheRead ?? 0,
    cacheWriteTokens: usage.cacheWrite ?? 0,
    totalTokens: usage.totalTokens ?? (usage.input ?? 0) + (usage.output ?? 0),
  };
}

export function emptyAgentUsage(): AgentUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
  };
}

export function normalizeAgentError(error: unknown): {
  code: string;
  message: string;
  retryable?: boolean;
  aborted?: boolean;
} {
  if (error instanceof AiAbortError) {
    return { code: 'ABORTED', message: error.message, aborted: true };
  }
  if (error instanceof DOMException && error.name === 'AbortError') {
    return { code: 'ABORTED', message: '任务已取消', aborted: true };
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return { code: 'ABORTED', message: '任务已取消', aborted: true };
  }
  if (error instanceof AiCoreError) {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
    };
  }
  return {
    code: 'AGENT_ERROR',
    message: error instanceof Error ? error.message : String(error),
    retryable: false,
  };
}

export const EMPTY_RESPONSE_FALLBACK =
  'The model finished without producing any text. No document or database change should be assumed. You can retry, switch model, or provide more specific instructions.';
