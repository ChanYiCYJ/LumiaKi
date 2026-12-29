import type { Db } from './repository';
import { isoNow, newId, parseJson } from './repository';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface ApprovalRecord {
  id: string;
  runId: string;
  conversationId: string | null;
  toolCallId: string;
  toolName: string;
  args: unknown;
  argsHash: string;
  status: ApprovalStatus;
  requestedBy: string;
  decidedBy: string | null;
  reason: string;
  createdAt: string;
  decidedAt: string | null;
  expiresAt: string;
  usedAt: string | null;
}

interface ApprovalRow {
  id: string;
  run_id: string;
  conversation_id: string | null;
  tool_call_id: string;
  tool_name: string;
  args_json: string;
  args_hash: string;
  status: ApprovalStatus;
  requested_by: string;
  decided_by: string | null;
  reason: string;
  created_at: string;
  decided_at: string | null;
  expires_at: string;
  used_at: string | null;
}

function mapApproval(row: ApprovalRow): ApprovalRecord {
  return {
    id: row.id,
    runId: row.run_id,
    conversationId: row.conversation_id,
    toolCallId: row.tool_call_id,
    toolName: row.tool_name,
    args: parseJson(row.args_json, null),
    argsHash: row.args_hash,
    status: row.status,
    requestedBy: row.requested_by,
    decidedBy: row.decided_by,
    reason: row.reason,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
  };
}

export class ApprovalRepository {
  constructor(private readonly db: Db) {}

  async create(input: {
    runId: string;
    conversationId?: string | null;
    toolCallId: string;
    toolName: string;
    args: unknown;
    argsHash: string;
    requestedBy: string;
    reason: string;
    ttlMinutes?: number;
  }): Promise<ApprovalRecord> {
    const id = newId();
    const now = isoNow();
    const ttl = Math.max(1, input.ttlMinutes ?? 30);
    const expiresAt = new Date(Date.now() + ttl * 60_000).toISOString();
    await this.db
      .prepare(
        `INSERT INTO approvals
          (id, run_id, conversation_id, tool_call_id, tool_name, args_json, args_hash, status,
           requested_by, reason, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.runId,
        input.conversationId ?? null,
        input.toolCallId,
        input.toolName,
        JSON.stringify(input.args ?? null),
        input.argsHash,
        input.requestedBy,
        input.reason,
        now,
        expiresAt,
      )
      .run();
    const record = await this.findById(id);
    if (!record) throw new Error('Failed to create approval');
    return record;
  }

  async findById(id: string): Promise<ApprovalRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM approvals WHERE id = ?')
      .bind(id)
      .first<ApprovalRow>();
    return row ? mapApproval(row) : null;
  }

  async list(input: { userId?: string; status?: ApprovalStatus; limit?: number } = {}): Promise<ApprovalRecord[]> {
    await this.expireOld();
    const status = input.status ?? 'pending';
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
    const usedFilter = status === 'approved' ? 'AND used_at IS NULL' : '';
    if (input.userId) {
      const { results } = await this.db
        .prepare(
          `SELECT * FROM approvals WHERE status = ? AND (requested_by = ? OR decided_by = ?) ${usedFilter} ORDER BY created_at DESC LIMIT ?`,
        )
        .bind(status, input.userId, input.userId, limit)
        .all<ApprovalRow>();
      return (results ?? []).map(mapApproval);
    }
    const { results } = await this.db
      .prepare(`SELECT * FROM approvals WHERE status = ? ${usedFilter} ORDER BY created_at DESC LIMIT ?`)
      .bind(status, limit)
      .all<ApprovalRow>();
    return (results ?? []).map(mapApproval);
  }

  async decide(input: {
    id: string;
    decision: 'approved' | 'rejected';
    decidedBy: string;
  }): Promise<ApprovalRecord | null> {
    await this.expireOld();
    const now = isoNow();
    const result = await this.db
      .prepare(
        `UPDATE approvals SET status = ?, decided_by = ?, decided_at = ?
         WHERE id = ? AND status = 'pending' AND expires_at > ?`,
      )
      .bind(input.decision, input.decidedBy, now, input.id, now)
      .run();
    if (Number(result.meta?.changes ?? 0) === 0) return null;
    return this.findById(input.id);
  }

  async expireOld(now = isoNow()): Promise<void> {
    await this.db
      .prepare("UPDATE approvals SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?")
      .bind(now)
      .run();
  }

  async markUsed(id: string, now = isoNow()): Promise<boolean> {
    const result = await this.db
      .prepare(
        "UPDATE approvals SET used_at = ? WHERE id = ? AND status = 'approved' AND used_at IS NULL",
      )
      .bind(now, id)
      .run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  /**
   * A deleted conversation can no longer provide the approval continuation
   * context. Invalidate its undecided/unused approvals instead of leaving
   * buttons in the approvals page that point at a missing conversation.
   */
  async expireForConversation(input: {
    conversationId: string;
    requestedBy: string;
    now?: string;
  }): Promise<void> {
    const now = input.now ?? isoNow();
    await this.db
      .prepare(
        `UPDATE approvals
         SET status = 'expired', decided_at = COALESCE(decided_at, ?)
         WHERE conversation_id = ? AND requested_by = ?
           AND status IN ('pending', 'approved') AND used_at IS NULL`,
      )
      .bind(now, input.conversationId, input.requestedBy)
      .run();
  }
}
