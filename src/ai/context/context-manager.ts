import type { AgentHistoryMessage, AgentMode } from '../types/agent';
import type { ChatCompletionMessage } from '../types/provider';
import type { PromptRegistry } from '../prompts/prompt-registry';
import {
  fitMessagesToBudget,
  type ContextFitStats,
} from './context-compression';
import type { ConversationContext } from './conversation-context';
import type { ContentContext } from './content-context';
import { formatSiteContext, type SiteContextData } from './site-context';

export interface ContextManagerOptions {
  prompts: PromptRegistry;
  conversations?: ConversationContext;
  content?: ContentContext;
  site?: () => Promise<SiteContextData | null>;
}

export interface PrepareContextInput {
  mode: AgentMode;
  permission: 'read' | 'write';
  userMessage: string;
  conversationId?: string;
  postId?: string;
  pageId?: string;
  toolNames: string[];
  pluginPromptLines?: string;
  pluginSections?: Array<{ id: string; title: string; content: string }>;
  finalizing?: boolean;
  finalizeReason?: string;
  planHint?: string;
  maxChars: number;
  /** When provided, replaces repository-loaded history (useful for tests). */
  history?: AgentHistoryMessage[];
}

export interface PreparedContext {
  systemPrompt: string;
  history: AgentHistoryMessage[];
  messages: ChatCompletionMessage[];
  stats: ContextFitStats;
  consumedChars: number;
}

export class ContextManager {
  constructor(private readonly options: ContextManagerOptions) {}

  async prepare(input: PrepareContextInput): Promise<PreparedContext> {
    const history =
      input.history ??
      (input.conversationId && this.options.conversations
        ? await this.options.conversations.load(input.conversationId)
        : []);

    let siteContext = '';
    try {
      siteContext = formatSiteContext(this.options.site ? await this.options.site() : null);
    } catch {
      siteContext = '';
    }
    let contentContext = '';
    try {
      if (this.options.content && input.postId) contentContext = await this.options.content.forPost(input.postId);
      else if (this.options.content && input.pageId) contentContext = await this.options.content.forPage(input.pageId);
    } catch {
      contentContext = '';
    }

    const systemPrompt = this.options.prompts.build({
      mode: input.mode,
      permission: input.permission,
      toolNames: input.toolNames,
      pluginPromptLines: input.pluginPromptLines,
      pluginSections: input.pluginSections,
      siteContext,
      contentContext,
      finalizing: input.finalizing,
      finalizeReason: input.finalizeReason,
      planHint: input.planHint,
    });

    const messages: ChatCompletionMessage[] = [
      { role: 'system', content: systemPrompt },
      ...history.map((message) => ({ role: message.role, content: message.content })),
      { role: 'user', content: input.userMessage },
    ];
    // Keep at least the system prompt + current user message. Leave a margin
    // for tool schemas, which are added by the runtime separately.
    const toolSchemaMargin = Math.min(24_000, Math.max(4_000, input.toolNames.length * 500));
    const fitted = fitMessagesToBudget(messages, {
      maxChars: Math.max(4_000, input.maxChars - toolSchemaMargin),
    });
    const leftoverHistory = fitted.messages
      .slice(1)
      .slice(0, -1)
      .filter((message): message is { role: 'user' | 'assistant'; content: string } =>
        message.role === 'user' || message.role === 'assistant',
      );
    return {
      systemPrompt,
      history: leftoverHistory,
      messages: fitted.messages,
      stats: fitted.stats,
      consumedChars: fitted.stats.keptChars,
    };
  }
}

export { formatSiteContext } from './site-context';
