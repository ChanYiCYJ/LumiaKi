import type { Db } from './repository';
import { isoNow, newId, parseJson, toJson } from './repository';

export type GenerationKind = 'article' | 'page' | 'site-config' | 'document-edit';
export type GenerationStatus = 'draft' | 'pending_approval' | 'applied' | 'discarded' | 'failed';

export interface GenerationRecord {
  id: string;
  kind: GenerationKind;
  title: string;
  status: GenerationStatus;
  targetType: string | null;
  targetId: string | null;
  providerId: string | null;
  modelId: string | null;
  lexicalState: unknown;
  litexml: string | null;
  markdown: string | null;
  schema: unknown;
  metadata: Record<string, unknown>;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  appliedAt: string | null;
  appliedBy: string | null;
}

interface GenerationRow {
  id: string;
  kind: GenerationKind;
  title: string;
  status: GenerationStatus;
  target_type: string | null;
  target_id: string | null;
  provider_id: string | null;
  model_id: string | null;
  lexical_state_json: string | null;
  litexml: string | null;
  markdown: string | null;
  schema_json: string | null;
  metadata_json: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  applied_at: string | null;
  applied_by: string | null;
}

function mapGeneration(row: GenerationRow): GenerationRecord {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    status: row.status,
    targetType: row.target_type,
    targetId: row.target_id,
    providerId: row.provider_id,
    modelId: row.model_id,
    lexicalState: parseJson(row.lexical_state_json, null),
    litexml: row.litexml,
    markdown: row.markdown,
    schema: parseJson(row.schema_json, null),
    metadata: parseJson(row.metadata_json, {}),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    appliedAt: row.applied_at,
    appliedBy: row.applied_by,
  };
}

export class GenerationRepository {
  constructor(private readonly db: Db) {}

  async create(input: {
    kind: GenerationKind;
    title: string;
    status?: GenerationStatus;
    targetType?: string | null;
    targetId?: string | null;
    providerId?: string | null;
    modelId?: string | null;
    lexicalState?: unknown;
    litexml?: string | null;
    markdown?: string | null;
    schema?: unknown;
    metadata?: Record<string, unknown>;
    createdBy?: string | null;
  }): Promise<GenerationRecord> {
    const id = newId();
    const now = isoNow();
    await this.db
      .prepare(
        `INSERT INTO generations
          (id, kind, title, status, target_type, target_id, provider_id, model_id, lexical_state_json,
           litexml, markdown, schema_json, metadata_json, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.kind,
        input.title,
        input.status ?? 'draft',
        input.targetType ?? null,
        input.targetId ?? null,
        input.providerId ?? null,
        input.modelId ?? null,
        input.lexicalState !== undefined ? JSON.stringify(input.lexicalState) : null,
        input.litexml ?? null,
        input.markdown ?? null,
        input.schema !== undefined ? JSON.stringify(input.schema) : null,
        toJson(input.metadata ?? {}),
        input.createdBy || null,
        now,
        now,
      )
      .run();
    const record = await this.getById(id);
    if (!record) throw new Error('Failed to create generation');
    return record;
  }

  async getById(id: string): Promise<GenerationRecord | null> {
    const row = await this.db.prepare('SELECT * FROM generations WHERE id = ?').bind(id).first<GenerationRow>();
    return row ? mapGeneration(row) : null;
  }

  async listByUser(input: { userId?: string; limit?: number } = {}): Promise<GenerationRecord[]> {
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
    const statement = input.userId
      ? this.db
          .prepare('SELECT * FROM generations WHERE created_by = ? ORDER BY created_at DESC LIMIT ?')
          .bind(input.userId, limit)
      : this.db.prepare('SELECT * FROM generations ORDER BY created_at DESC LIMIT ?').bind(limit);
    const { results } = await statement.all<GenerationRow>();
    return (results ?? []).map(mapGeneration);
  }

  async countByUserAndStatus(userId: string, status: GenerationStatus): Promise<number> {
    const row = await this.db
      .prepare('SELECT COUNT(*) AS total FROM generations WHERE created_by = ? AND status = ?')
      .bind(userId, status)
      .first<{ total: number }>();
    return Number(row?.total ?? 0);
  }

  async updateStatus(input: {
    id: string;
    status: GenerationStatus;
    targetType?: string | null;
    targetId?: string | null;
    appliedBy?: string | null;
  }): Promise<GenerationRecord | null> {
    const now = isoNow();
    await this.db
      .prepare(
        `UPDATE generations SET status = ?, target_type = COALESCE(?, target_type),
           target_id = COALESCE(?, target_id), applied_at = CASE WHEN ? = 'applied' THEN ? ELSE applied_at END,
           applied_by = COALESCE(?, applied_by), updated_at = ? WHERE id = ?`,
      )
      .bind(
        input.status,
        input.targetType ?? null,
        input.targetId ?? null,
        input.status,
        now,
        input.appliedBy || null,
        now,
        input.id,
      )
      .run();
    return this.getById(input.id);
  }
}
