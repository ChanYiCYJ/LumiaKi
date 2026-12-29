import type { AgentHistoryMessage } from '../types/agent';

export interface ConversationHistoryPort {
  listMessages(input: {
    conversationId: string;
    limit: number;
  }): Promise<Array<{ role: string; content: string }>>;
}

export class ConversationContext {
  constructor(
    private readonly port: ConversationHistoryPort,
    private readonly options: { maxMessages?: number } = {},
  ) {}

  async load(conversationId: string): Promise<AgentHistoryMessage[]> {
    const rows = await this.port.listMessages({
      conversationId,
      limit: this.options.maxMessages ?? 40,
    });
    const out: AgentHistoryMessage[] = [];
    for (const row of rows) {
      if (row.role !== 'user' && row.role !== 'assistant') continue;
      const content = row.content.trim();
      if (!content) continue;
      const last = out[out.length - 1];
      if (last && last.role === row.role) {
        // Some providers reject consecutive same-role messages. Merging keeps
        // the transcript valid without inventing content.
        last.content = `${last.content}\n\n${content}`;
      } else {
        out.push({ role: row.role, content });
      }
    }
    return out;
  }
}
