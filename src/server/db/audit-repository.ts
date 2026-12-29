import type { Db } from './repository';
import { isoNow, newId, parseJson, toJson } from './repository';

export interface AuditLogRecord {
  id: string;
  requestId: string | null;
  actorId: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  status: string;
  metadata: unknown;
  createdAt: string;
}

interface AuditRow {
  id: string;
  request_id: string | null;
  actor_id: string | null;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  status: string;
  metadata_json: string;
  created_at: string;
}

export class AuditRepository {
  constructor(private readonly db: Db) {}

  async record(input: {
    requestId?: string | null;
    actorId?: string | null;
    action: string;
    resourceType?: string | null;
    resourceId?: string | null;
    status?: string;
    metadata?: unknown;
  }): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO audit_logs
          (id, request_id, actor_id, action, resource_type, resource_id, status, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        newId(),
        input.requestId ?? null,
        input.actorId ?? null,
        input.action,
        input.resourceType ?? null,
        input.resourceId ?? null,
        input.status ?? 'success',
        toJson(input.metadata ?? {}),
        isoNow(),
      )
      .run();
  }

  async list(input: { limit?: number } = {}): Promise<AuditLogRecord[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?')
      .bind(Math.min(Math.max(input.limit ?? 50, 1), 200))
      .all<AuditRow>();
    return (results ?? []).map((row) => ({
      id: row.id,
      requestId: row.request_id,
      actorId: row.actor_id,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      status: row.status,
      metadata: parseJson(row.metadata_json, {}),
      createdAt: row.created_at,
    }));
  }
}
