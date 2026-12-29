import type { ChatCompletionMessage } from '../types/provider';

export interface ContextFitStats {
  inputMessages: number;
  keptMessages: number;
  droppedMessages: number;
  inputChars: number;
  keptChars: number;
  maxChars: number;
  truncated: boolean;
  clampedToolResults: number;
}

export function messageChars(message: ChatCompletionMessage): number {
  if (message.role === 'assistant') {
    return (
      (message.content?.length ?? 0) +
      (message.toolCalls?.reduce((sum, call) => sum + call.name.length + call.arguments.length, 0) ?? 0)
    );
  }
  return message.content.length;
}

export function messagesChars(messages: ChatCompletionMessage[]): number {
  return messages.reduce((sum, message) => sum + messageChars(message), 0);
}

/**
 * Cheap but conservative token estimate. It is deliberately provider-agnostic:
 * CJK text is close to one token per 1.5 chars, Latin text closer to 1/4 chars.
 */
export function estimateTokens(text: string): number {
  let cjk = 0;
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code >= 0x2e80) cjk += 1;
  }
  const rest = Math.max(0, text.length - cjk);
  return Math.ceil(cjk / 1.5 + rest / 4) + 4;
}

export function estimateMessagesTokens(messages: ChatCompletionMessage[]): number {
  return messages.reduce((sum, message) => {
    if (message.role === 'assistant') {
      return (
        sum +
        estimateTokens(message.content ?? '') +
        (message.toolCalls?.reduce((n, call) => n + estimateTokens(call.arguments) + 8, 0) ?? 0)
      );
    }
    return sum + estimateTokens(message.content) + 8;
  }, 0);
}

function truncateText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  if (limit <= 24) return text.slice(0, Math.max(0, limit));
  return `${text.slice(0, limit - 24)}\n…[truncated ${text.length - (limit - 24)} chars]`;
}

interface FitOptions {
  /** Character budget for the whole request. Zero/undefined means no limit. */
  maxChars?: number;
  maxToolResultChars?: number;
  maxUserMessageChars?: number;
}

/**
 * Keeps system instructions and the current user turn, then includes as many
 * recent history messages as fit. Oversized tool outputs are clamped first.
 * When older turns must be dropped, a factual system note is added; no content
 * is silently paraphrased and no fake summary is produced.
 */
export function fitMessagesToBudget(
  input: ChatCompletionMessage[],
  options: FitOptions = {},
): { messages: ChatCompletionMessage[]; stats: ContextFitStats } {
  const maxChars = options.maxChars ?? 0;
  const maxToolResultChars = options.maxToolResultChars ?? 8_000;
  const maxUserMessageChars = options.maxUserMessageChars ?? 24_000;
  const originalChars = messagesChars(input);
  let clampedToolResults = 0;

  let messages = input.map((message) => {
    if (message.role === 'tool' && message.content.length > maxToolResultChars) {
      clampedToolResults += 1;
      return { ...message, content: truncateText(message.content, maxToolResultChars) };
    }
    if (message.role === 'user' && message.content.length > maxUserMessageChars) {
      return { ...message, content: truncateText(message.content, maxUserMessageChars) };
    }
    return message;
  });

  if (!maxChars || messagesChars(messages) <= maxChars) {
    return {
      messages,
      stats: {
        inputMessages: input.length,
        keptMessages: messages.length,
        droppedMessages: 0,
        inputChars: originalChars,
        keptChars: messagesChars(messages),
        maxChars,
        truncated: clampedToolResults > 0,
        clampedToolResults,
      },
    };
  }

  const systemMessages = messages.filter((message) => message.role === 'system');
  const nonSystem = messages.filter((message) => message.role !== 'system');
  let lastUserIndex = -1;
  for (let i = nonSystem.length - 1; i >= 0; i -= 1) {
    if (nonSystem[i]!.role === 'user') {
      lastUserIndex = i;
      break;
    }
  }
  if (lastUserIndex === -1) lastUserIndex = Math.max(0, nonSystem.length - 1);

  const beforeCurrent = nonSystem.slice(0, lastUserIndex);
  const currentTurn = nonSystem.slice(lastUserIndex);
  const omissionNote: ChatCompletionMessage = {
    role: 'system',
    content:
      '[Context note] Earlier conversation messages were omitted to fit the model context window. Do not invent their contents; ask the user if missing information is essential.',
  };

  let budget = maxChars - 200;
  let chosenSystem = [...systemMessages];
  // Always preserve a system omission note when history will be dropped.
  budget -= messageChars(omissionNote);
  budget -= chosenSystem.reduce((sum, message) => sum + messageChars(message), 0);
  if (budget < 0) {
    // Clamp system context proportionally if user-supplied site/content context
    // was unexpectedly huge.
    const systemTextBudget = Math.max(1_000, Math.floor(maxChars * 0.45));
    let remaining = systemTextBudget;
    chosenSystem = chosenSystem.map((message) => {
      if (remaining <= 0) return { ...message, content: '[context omitted]' };
      const content = truncateText(message.content, remaining);
      remaining -= content.length;
      return { ...message, content };
    });
    budget = maxChars - 200 - chosenSystem.reduce((sum, message) => sum + messageChars(message), 0);
    budget -= messageChars(omissionNote);
  }

  // The current turn (last user request + any tool results/assistant messages
  // after it) is the most important part. If it alone does not fit, keep the
  // user request and drop the oldest extra messages in the turn.
  let current = currentTurn;
  let currentChars = current.reduce((sum, message) => sum + messageChars(message), 0);
  while (currentChars > budget && current.length > 1) {
    // Drop the earliest non-user message in the current turn (usually an old
    // assistant/tool pair) before touching the user's request.
    const dropIndex = current.findIndex((message) => message.role !== 'user');
    if (dropIndex < 0) break;
    currentChars -= messageChars(current[dropIndex]!);
    current = [...current.slice(0, dropIndex), ...current.slice(dropIndex + 1)];
  }
  const lastUserIndexInCurrent = current.reduce(
    (found, message, index) => (message.role === 'user' ? index : found),
    -1,
  );
  if (currentChars > budget && lastUserIndexInCurrent >= 0) {
    const user = current[lastUserIndexInCurrent]!;
    if (user.role === 'user') {
      const available = Math.max(500, messageChars(user) - (currentChars - budget));
      const clamped: ChatCompletionMessage = {
        ...user,
        content: truncateText(user.content, available),
      };
      current = current.map((message, index) =>
        index === lastUserIndexInCurrent ? clamped : message,
      );
      currentChars = current.reduce((sum, message) => sum + messageChars(message), 0);
    }
  }
  budget -= currentChars;

  // Add prior history from newest to oldest while it fits.
  const keptBefore: ChatCompletionMessage[] = [];
  let droppedBefore = 0;
  for (let i = beforeCurrent.length - 1; i >= 0; i -= 1) {
    const message = beforeCurrent[i]!;
    const size = messageChars(message);
    if (size <= budget) {
      keptBefore.unshift(message);
      budget -= size;
    } else {
      // Conversation history is contiguous: do not skip a recent message and
      // keep an older one, because that would silently detach follow-up turns
      // from their context.
      droppedBefore = i + 1;
      break;
    }
  }

  const droppedFromCurrent = currentTurn.length - current.length;
  const truncated =
    clampedToolResults > 0 ||
    droppedBefore > 0 ||
    droppedFromCurrent > 0 ||
    messagesChars([...chosenSystem, ...keptBefore, ...current]) < originalChars;
  if (droppedBefore > 0 || droppedFromCurrent > 0) {
    chosenSystem = [...chosenSystem, omissionNote];
  }
  messages = [...chosenSystem, ...keptBefore, ...current];
  return {
    messages,
    stats: {
      inputMessages: input.length,
      keptMessages: messages.length,
      droppedMessages: droppedBefore + droppedFromCurrent,
      inputChars: originalChars,
      keptChars: messagesChars(messages),
      maxChars,
      truncated: truncated || droppedBefore + droppedFromCurrent > 0,
      clampedToolResults,
    },
  };
}
