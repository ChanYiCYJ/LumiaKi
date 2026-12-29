import type { Db } from './repository';
import { isoNow, newId, parseJson, toJson } from './repository';

export interface ApiTokenRecord {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdBy: string | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface ApiTokenRow {
  id: string;
  name: string;
  prefix: string;
  token_hash: string;
  scopes_json: string;
  created_by: string | null;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

function mapToken(row: ApiTokenRow): ApiTokenRecord {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: parseJson<string[]>(row.scopes_json, []),
    createdBy: row.created_by,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

export class ApiTokenRepository {
  constructor(private readonly db: Db) {}

  async create(input: {
    name: string;
    prefix: string;
    tokenHash: string;
    scopes: string[];
    createdBy: string | null;
    expiresAt: string | null;
  }): Promise<ApiTokenRecord> {
    const id = newId();
    await this.db
      .prepare(
        `INSERT INTO api_tokens
          (id, name, prefix, token_hash, scopes_json, created_by, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.name,
        input.prefix,
        input.tokenHash,
        toJson(input.scopes),
        input.createdBy,
        input.expiresAt,
        isoNow(),
      )
      .run();
    const created = await this.findById(id);
    if (!created) throw new Error('Failed to create API token');
    return created;
  }

  async findById(id: string): Promise<ApiTokenRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM api_tokens WHERE id = ?')
      .bind(id)
      .first<ApiTokenRow>();
    return row ? mapToken(row) : null;
  }

  /** 认证时使用：返回值包含 token_hash，调用方不得对外暴露。 */
  async findSecretByPrefix(prefix: string): Promise<(ApiTokenRecord & { tokenHash: string }) | null> {
    const row = await this.db
      .prepare('SELECT * FROM api_tokens WHERE prefix = ?')
      .bind(prefix)
      .first<ApiTokenRow>();
    return row ? { ...mapToken(row), tokenHash: row.token_hash } : null;
  }

  async list(): Promise<ApiTokenRecord[]> {
    const result = await this.db
      .prepare('SELECT * FROM api_tokens ORDER BY created_at DESC LIMIT 100')
      .all<ApiTokenRow>();
    return (result.results ?? []).map(mapToken);
  }

  async listByCreator(createdBy: string): Promise<ApiTokenRecord[]> {
    const result = await this.db
      .prepare('SELECT * FROM api_tokens WHERE created_by = ? ORDER BY created_at DESC LIMIT 100')
      .bind(createdBy)
      .all<ApiTokenRow>();
    return (result.results ?? []).map(mapToken);
  }

  async touch(id: string, at = isoNow()): Promise<void> {
    await this.db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').bind(at, id).run();
  }

  async revoke(id: string, at = isoNow()): Promise<boolean> {
    const result = await this.db
      .prepare('UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .bind(at, id)
      .run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  async deleteRevoked(id: string): Promise<boolean> {
    const result = await this.db
      .prepare('DELETE FROM api_tokens WHERE id = ? AND revoked_at IS NOT NULL')
      .bind(id)
      .run();
    return Number(result.meta?.changes ?? 0) > 0;
  }
}
