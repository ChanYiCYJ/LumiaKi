import type { Db } from './repository';
import { isoNow, newId, parseJson, toJson } from './repository';

export interface ConversationRecord {
  id: string;
  userId: string;
  title: string;
  scopePageId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  attachments: MessageAttachment[];
  providerId: string | null;
  modelId: string | null;
  runId: string | null;
  createdAt: string;
}

/**
 * A compact, display-safe reference to one uploaded media row. URLs always
 * come from the server-side media record, never from a chat request body.
 */
export interface MessageAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  url: string;
  altText: string | null;
}

interface ConversationRow {
  id: string;
  user_id: string;
  title: string;
  scope_page_id: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  attachments_json: string | null;
  provider_id: string | null;
  model_id: string | null;
  run_id: string | null;
  created_at: string;
}

function mapConversation(row: ConversationRow): ConversationRecord {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    scopePageId: row.scope_page_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessage(row: MessageRow): MessageRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content,
    attachments: normalizeAttachments(parseJson(row.attachments_json, [])),
    providerId: row.provider_id,
    modelId: row.model_id,
    runId: row.run_id,
    createdAt: row.created_at,
  };
}

function normalizeAttachments(value: unknown): MessageAttachment[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .flatMap((item) => {
      if (
        typeof item.id !== 'string' ||
        typeof item.filename !== 'string' ||
        typeof item.mimeType !== 'string' ||
        typeof item.size !== 'number' ||
        typeof item.url !== 'string'
      ) {
        return [];
      }
      return [
        {
          id: item.id,
          filename: item.filename,
          mimeType: item.mimeType,
          size: item.size,
          url: item.url,
          altText: typeof item.altText === 'string' ? item.altText : null,
        },
      ];
    });
}

export class ConversationRepository {
  constructor(private readonly db: Db) {}

  async create(input: {
    userId: string;
    title: string;
    scopePageId?: string | null;
  }): Promise<ConversationRecord> {
    const id = newId();
    const now = isoNow();
    await this.db
      .prepare(
        `INSERT INTO conversations
          (id, user_id, title, scope_page_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, input.userId, input.title.slice(0, 160), input.scopePageId ?? null, now, now)
      .run();
    const record = await this.getById(id);
    if (!record) throw new Error('Failed to create conversation');
    return record;
  }

  async getById(id: string): Promise<ConversationRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM conversations WHERE id = ?')
      .bind(id)
      .first<ConversationRow>();
    return row ? mapConversation(row) : null;
  }

  async listByUser(
    userId: string,
    limit = 50,
    query?: string,
    scopePageId: string | null = null,
  ): Promise<ConversationRecord[]> {
    const trimmed = query?.trim();
    const pattern = trimmed ? `%${trimmed.replace(/[\\%_]/g, '\\$&')}%` : null;
    const { results } = await this.db
      .prepare(
        `SELECT * FROM conversations
         WHERE user_id = ? AND scope_page_id IS ? AND (? IS NULL OR title LIKE ? ESCAPE '\\')
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .bind(
        userId,
        scopePageId,
        pattern,
        pattern,
        Math.min(Math.max(limit, 1), 200),
      )
      .all<ConversationRow>();
    return (results ?? []).map(mapConversation);
  }

  async countByUser(userId: string): Promise<number> {
    const row = await this.db
      .prepare('SELECT COUNT(*) AS total FROM conversations WHERE user_id = ?')
      .bind(userId)
      .first<{ total: number }>();
    return Number(row?.total ?? 0);
  }

  async rename(input: { id: string; userId: string; title: string }): Promise<ConversationRecord | null> {
    const title = input.title.trim().slice(0, 160);
    if (!title) return null;
    const result = await this.db
      .prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .bind(title, isoNow(), input.id, input.userId)
      .run();
    if (Number(result.meta?.changes ?? 0) === 0) return null;
    return this.getById(input.id);
  }

  async delete(input: { id: string; userId: string }): Promise<boolean> {
    const result = await this.db
      .prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?')
      .bind(input.id, input.userId)
      .run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  async touch(id: string, title?: string): Promise<void> {
    if (title) {
      await this.db
        .prepare('UPDATE conversations SET updated_at = ?, title = ? WHERE id = ?')
        .bind(isoNow(), title.slice(0, 160), id)
        .run();
    } else {
      await this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').bind(isoNow(), id).run();
    }
  }

  async addMessage(input: {
    conversationId: string;
    role: MessageRecord['role'];
    content: string;
    attachments?: MessageAttachment[];
    providerId?: string | null;
    modelId?: string | null;
    runId?: string | null;
  }): Promise<MessageRecord> {
    const id = newId();
    const now = isoNow();
    await this.db
      .prepare(
        `INSERT INTO messages
          (id, conversation_id, role, content, attachments_json, provider_id, model_id, run_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.conversationId,
        input.role,
        input.content,
        toJson(input.attachments ?? []),
        input.providerId ?? null,
        input.modelId ?? null,
        input.runId ?? null,
        now,
      )
      .run();
    await this.touch(input.conversationId);
    const row = await this.db.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first<MessageRow>();
    if (!row) throw new Error('Failed to save message');
    return mapMessage(row);
  }

  async listMessages(input: { conversationId: string; limit: number }): Promise<MessageRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT id, conversation_id, role, content, attachments_json, provider_id, model_id, run_id, created_at FROM (
           SELECT rowid AS sort_rowid, * FROM messages WHERE conversation_id = ?
           ORDER BY created_at DESC, rowid DESC LIMIT ?
         ) ORDER BY created_at ASC, sort_rowid ASC`,
      )
      .bind(input.conversationId, Math.min(Math.max(input.limit, 1), 200))
      .all<MessageRow>();
    return (results ?? []).map(mapMessage);
  }
}
