import type { AgentHistoryMessage } from '../types/agent';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { ResolvedModel } from '../types/provider';
import type { AssistantMessage, Message } from '@earendil-works/pi-ai';
import { emptyPiUsage } from '../runtime/pi-stream';

function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (part && typeof part === 'object' && 'text' in part) {
        return String((part as { text?: unknown }).text ?? '');
      }
      return '';
    })
    .join('');
}

export function toPiHistory(
  history: AgentHistoryMessage[],
  resolved: ResolvedModel,
): AgentMessage[] {
  const out: AgentMessage[] = [];
  for (const item of history) {
    const content = item.content.trim();
    if (!content) continue;
    if (item.role === 'user') {
      out.push({ role: 'user', content, timestamp: Date.now() });
    } else {
      const message: AssistantMessage = {
        role: 'assistant',
        content: [{ type: 'text', text: content }],
        api: 'openai-completions',
        provider: resolved.provider.id,
        model: resolved.model.id,
        usage: emptyPiUsage(),
        stopReason: 'stop',
        timestamp: Date.now(),
      };
      out.push(message);
    }
  }
  return out;
}

export function piMessageChars(message: AgentMessage): number {
  const role = (message as { role?: string }).role;
  if (role === 'assistant') {
    const assistant = message as AssistantMessage;
    return assistant.content.reduce((sum, block) => {
      if (block.type === 'text') return sum + block.text.length;
      if (block.type === 'thinking') return sum + block.thinking.length;
      if (block.type === 'toolCall') return sum + block.name.length + JSON.stringify(block.arguments ?? {}).length;
      return sum;
    }, 0);
  }
  if (role === 'toolResult') {
    return textOfContent((message as any).content).length;
  }
  return textOfContent((message as any).content).length;
}

function clampToolResult(message: AgentMessage, limit: number): AgentMessage {
  if ((message as { role?: string }).role !== 'toolResult') return message;
  const result = message as Extract<Message, { role: 'toolResult' }>;
  const text = textOfContent(result.content);
  if (text.length <= limit) return message;
  return {
    ...result,
    content: [{ type: 'text', text: `${text.slice(0, limit)}\n…[tool result truncated]` }],
  };
}

/**
 * Pair-aware context fitter for pi transcripts. It only drops whole earlier
 * user-turn segments, preserving assistant tool calls together with their tool
 * results. The current user turn is always retained and individual oversized
 * tool results are clamped. System messages (including tool declarations) are
 * never dropped here.
 */
export function fitPiTranscript(
  messages: AgentMessage[],
  maxChars: number,
): { messages: AgentMessage[]; chars: number; dropped: number; clamped: number } {
  const total = messages.reduce((sum, message) => sum + piMessageChars(message), 0);
  if (!maxChars || total <= maxChars) {
    return { messages, chars: total, dropped: 0, clamped: 0 };
  }

  let systemEnd = 0;
  while (systemEnd < messages.length && (messages[systemEnd] as { role?: string }).role === 'system') {
    systemEnd += 1;
  }
  const system = messages.slice(0, systemEnd);
  const body = messages.slice(systemEnd);
  const segments: AgentMessage[][] = [];
  let current: AgentMessage[] = [];
  for (const message of body) {
    if ((message as { role?: string }).role === 'user' && current.length > 0) {
      segments.push(current);
      current = [];
    }
    current.push(message);
  }
  if (current.length > 0) segments.push(current);
  if (segments.length === 0) {
    return { messages, chars: total, dropped: 0, clamped: 0 };
  }

  let clamped = 0;
  let currentSegment = segments[segments.length - 1]!;
  let systemChars = system.reduce((sum, message) => sum + piMessageChars(message), 0);
  let currentChars = currentSegment.reduce((sum, message) => sum + piMessageChars(message), 0);
  let budget = maxChars - systemChars;
  // Clamp oversized tool results in the current turn first.
  const compactToolLimit = 6_000;
  if (currentChars > budget) {
    currentSegment = currentSegment.map((message) => {
      const before = piMessageChars(message);
      const after = clampToolResult(message, compactToolLimit);
      const changed = piMessageChars(after) < before;
      if (changed) clamped += 1;
      return after;
    });
    currentChars = currentSegment.reduce((sum, message) => sum + piMessageChars(message), 0);
  }

  // If the current turn is still over budget, clamp its user message too.
  if (currentChars > budget) {
    const userLimit = Math.max(4_000, Math.floor(budget * 0.65));
    currentSegment = currentSegment.map((message) => {
      if ((message as { role?: string }).role !== 'user') return message;
      const existing = message as Extract<Message, { role: 'user' }>;
      const text = textOfContent(existing.content);
      if (text.length <= userLimit) return message;
      clamped += 1;
      return {
        ...existing,
        content: `${text.slice(0, userLimit)}\n…[current request truncated to fit context window]`,
      };
    });
    currentChars = currentSegment.reduce((sum, message) => sum + piMessageChars(message), 0);
  }

  const kept: AgentMessage[][] = [];
  let used = currentChars;
  let dropped = 0;
  for (let i = segments.length - 2; i >= 0; i -= 1) {
    const segment = segments[i]!;
    const size = segment.reduce((sum, message) => sum + piMessageChars(message), 0);
    if (used + size <= budget) {
      kept.unshift(segment);
      used += size;
    } else {
      // Keep history contiguous: once a recent segment does not fit, none of
      // the older segments are included either.
      dropped = i + 1;
      break;
    }
  }
  const systemCharsFinal = system.reduce((sum, message) => sum + piMessageChars(message), 0);
  return {
    messages: [...system, ...kept.flat(), ...currentSegment],
    chars: systemCharsFinal + used,
    dropped,
    clamped,
  };
}

export function contextCharBudget(resolved: ResolvedModel, maxContextChars: number): number {
  // Leave room for tool schemas and response framing. ~3 chars/token is
  // conservative for mixed CJK/Latin content.
  return Math.max(
    8_000,
    Math.min(maxContextChars, Math.floor(resolved.model.contextWindow * 2.6)),
  );
}
