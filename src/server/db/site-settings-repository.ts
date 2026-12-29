import type { Db } from './repository';
import { isoNow, parseJson, toJson } from './repository';

export class SiteSettingsRepository {
  constructor(private readonly db: Db) {}

  async getAll(): Promise<Record<string, unknown>> {
    const { results } = await this.db
      .prepare('SELECT key, value_json FROM site_settings ORDER BY key')
      .all<{ key: string; value_json: string }>();
    const out: Record<string, unknown> = {};
    for (const row of results ?? []) out[row.key] = parseJson(row.value_json, null);
    return out;
  }

  async get(key: string): Promise<unknown> {
    const row = await this.db
      .prepare('SELECT value_json FROM site_settings WHERE key = ?')
      .bind(key)
      .first<{ value_json: string }>();
    return row ? parseJson(row.value_json, null) : undefined;
  }

  async setMany(patch: Record<string, unknown>, actorId: string | null): Promise<void> {
    const now = isoNow();
    const statements = Object.entries(patch).map(([key, value]) =>
      this.db
        .prepare(
          `INSERT INTO site_settings (key, value_json, updated_by, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET
             value_json = excluded.value_json,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`,
        )
        .bind(key, toJson(value), actorId, now),
    );
    if (statements.length > 0) await this.db.batch(statements);
  }
}
