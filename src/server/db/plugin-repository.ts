import type { Db } from './repository';
import { isoNow, intToBool, parseJson, toJson } from './repository';

export interface PluginRowRecord {
  id: string;
  name: string;
  version: string;
  description: string;
  source: 'builtin' | 'declarative';
  enabled: boolean;
  manifest: unknown;
  createdAt: string;
  updatedAt: string;
}

interface PluginRow {
  id: string;
  name: string;
  version: string;
  description: string;
  source: 'builtin' | 'declarative';
  enabled: number;
  manifest_json: string;
  created_at: string;
  updated_at: string;
}

function mapPlugin(row: PluginRow): PluginRowRecord {
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    description: row.description,
    source: row.source,
    enabled: intToBool(row.enabled),
    manifest: parseJson(row.manifest_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class PluginRepository {
  constructor(private readonly db: Db) {}

  async list(): Promise<PluginRowRecord[]> {
    const { results } = await this.db.prepare('SELECT * FROM plugins ORDER BY id ASC').all<PluginRow>();
    return (results ?? []).map(mapPlugin);
  }

  async getById(id: string): Promise<PluginRowRecord | null> {
    const row = await this.db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first<PluginRow>();
    return row ? mapPlugin(row) : null;
  }

  /**
   * Ensures a built-in plugin has a row without overwriting a user's existing
   * enabled/disabled choice. Returns the persisted row.
   */
  async ensureBuiltin(input: {
    id: string;
    name: string;
    version: string;
    description: string;
    enabledByDefault?: boolean;
  }): Promise<PluginRowRecord> {
    const existing = await this.getById(input.id);
    if (existing) {
      if (
        existing.name !== input.name ||
        existing.version !== input.version ||
        existing.description !== input.description
      ) {
        await this.db
          .prepare(
            `UPDATE plugins SET name = ?, version = ?, description = ?, updated_at = ? WHERE id = ?`,
          )
          .bind(input.name, input.version, input.description, isoNow(), input.id)
          .run();
        return (await this.getById(input.id))!;
      }
      return existing;
    }
    const now = isoNow();
    await this.db
      .prepare(
        `INSERT INTO plugins (id, name, version, description, source, enabled, manifest_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'builtin', ?, '{}', ?, ?)
         ON CONFLICT(id) DO NOTHING`,
      )
      .bind(
        input.id,
        input.name,
        input.version,
        input.description,
        input.enabledByDefault === false ? 0 : 1,
        now,
        now,
      )
      .run();
    const row = await this.getById(input.id);
    if (!row) throw new Error('Failed to ensure plugin row');
    return row;
  }

  async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    const result = await this.db
      .prepare('UPDATE plugins SET enabled = ?, updated_at = ? WHERE id = ?')
      .bind(enabled ? 1 : 0, isoNow(), id)
      .run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  async upsertDeclarative(input: {
    id: string;
    name: string;
    version: string;
    description: string;
    enabled: boolean;
    manifest: unknown;
  }): Promise<PluginRowRecord> {
    const now = isoNow();
    await this.db
      .prepare(
        `INSERT INTO plugins (id, name, version, description, source, enabled, manifest_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'declarative', ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, version = excluded.version, description = excluded.description,
           source = 'declarative', enabled = excluded.enabled, manifest_json = excluded.manifest_json,
           updated_at = excluded.updated_at`,
      )
      .bind(
        input.id,
        input.name,
        input.version,
        input.description,
        input.enabled ? 1 : 0,
        toJson(input.manifest),
        now,
        now,
      )
      .run();
    const row = await this.getById(input.id);
    if (!row) throw new Error('Failed to upsert declarative plugin');
    return row;
  }

  async getSettings(pluginId: string): Promise<Record<string, unknown>> {
    const { results } = await this.db
      .prepare('SELECT key, value_json FROM plugin_settings WHERE plugin_id = ? ORDER BY key')
      .bind(pluginId)
      .all<{ key: string; value_json: string }>();
    const out: Record<string, unknown> = {};
    for (const row of results ?? []) out[row.key] = parseJson(row.value_json, null);
    return out;
  }

  async setSettings(pluginId: string, settings: Record<string, unknown>): Promise<void> {
    const now = isoNow();
    const statements = [this.db.prepare('DELETE FROM plugin_settings WHERE plugin_id = ?').bind(pluginId)];
    for (const [key, value] of Object.entries(settings)) {
      statements.push(
        this.db
          .prepare(
            'INSERT INTO plugin_settings (plugin_id, key, value_json, updated_at) VALUES (?, ?, ?, ?)',
          )
          .bind(pluginId, key, toJson(value), now),
      );
    }
    await this.db.batch(statements);
  }

  async replacePermissions(
    pluginId: string,
    permissions: string[],
    grantedBy: string | null,
  ): Promise<void> {
    const now = isoNow();
    const statements = [this.db.prepare('DELETE FROM plugin_permissions WHERE plugin_id = ?').bind(pluginId)];
    for (const permission of permissions) {
      statements.push(
        this.db
          .prepare(
            'INSERT INTO plugin_permissions (plugin_id, permission, granted_by, created_at) VALUES (?, ?, ?, ?)',
          )
          .bind(pluginId, permission, grantedBy, now),
      );
    }
    await this.db.batch(statements);
  }
}
