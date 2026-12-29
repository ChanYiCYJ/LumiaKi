import type { Db } from './repository';
import { isoNow, newId, parseJson, toJson } from './repository';

export interface ContentImportRecord {
  id: string;
  source: string;
  externalId: string;
  checksum: string;
  targetType: string;
  targetId: string;
  status: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface ContentImportRow {
  id: string;
  source: string;
  external_id: string;
  checksum: string;
  target_type: string;
  target_id: string;
  status: string;
  metadata_json: string;
  created_at: string;
  updated_at: string;
}

function mapRow(row: ContentImportRow): ContentImportRecord {
  return {
    id: row.id,
    source: row.source,
    externalId: row.external_id,
    checksum: row.checksum,
    targetType: row.target_type,
    targetId: row.target_id,
    status: row.status,
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ContentImportRepository {
  constructor(private readonly db: Db) {}

  async findByExternal(source: string, externalId: string): Promise<ContentImportRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM content_imports WHERE source = ? AND external_id = ?')
      .bind(source, externalId)
      .first<ContentImportRow>();
    return row ? mapRow(row) : null;
  }

  async record(input: {
    source: string;
    externalId: string;
    checksum: string;
    targetType: string;
    targetId: string;
    metadata?: Record<string, unknown>;
  }): Promise<ContentImportRecord> {
    const now = isoNow();
    const existing = await this.findByExternal(input.source, input.externalId);
    if (existing) {
      await this.db
        .prepare(
          `UPDATE content_imports
             SET checksum = ?, target_type = ?, target_id = ?, metadata_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          input.checksum,
          input.targetType,
          input.targetId,
          toJson(input.metadata ?? {}),
          now,
          existing.id,
        )
        .run();
      const updated = await this.findByExternal(input.source, input.externalId);
      if (!updated) throw new Error('Failed to update content import mapping');
      return updated;
    }
    const id = newId();
    await this.db
      .prepare(
        `INSERT INTO content_imports
          (id, source, external_id, checksum, target_type, target_id, status, metadata_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'imported', ?, ?, ?)`,
      )
      .bind(
        id,
        input.source,
        input.externalId,
        input.checksum,
        input.targetType,
        input.targetId,
        toJson(input.metadata ?? {}),
        now,
        now,
      )
      .run();
    const created = await this.findByExternal(input.source, input.externalId);
    if (!created) throw new Error('Failed to record content import');
    return created;
  }
}
