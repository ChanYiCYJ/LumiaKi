import type { Db } from './repository';
import { isoNow, newId, intToBool } from './repository';
import type { ProviderConfig, ProviderKind } from '@/ai/types/provider';

interface ProviderRow {
  id: string;
  name: string;
  kind: ProviderKind;
  base_url: string;
  secret_name: string;
  enabled: number;
  is_builtin: number;
  created_at: string;
  updated_at: string;
}

interface ModelRow {
  id: string;
  provider_id: string;
  model_id: string;
  label: string;
  context_window: number;
  max_output_tokens: number;
  default_temperature: number;
  supports_streaming: number;
  supports_tools: number;
  supports_vision: number;
  enabled: number;
}

export class ProviderRepository {
  constructor(private readonly db: Db) {}

  async listWithModels(): Promise<ProviderConfig[]> {
    const providers = await this.db
      .prepare('SELECT * FROM model_providers ORDER BY name ASC')
      .all<ProviderRow>();
    const models = await this.db.prepare('SELECT * FROM model_configs ORDER BY provider_id, model_id').all<ModelRow>();
    const byProvider = new Map<string, ModelRow[]>();
    for (const model of models.results ?? []) {
      const list = byProvider.get(model.provider_id) ?? [];
      list.push(model);
      byProvider.set(model.provider_id, list);
    }
    return (providers.results ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      baseUrl: row.base_url,
      secretName: row.secret_name,
      enabled: intToBool(row.enabled),
      builtin: intToBool(row.is_builtin),
      models: (byProvider.get(row.id) ?? []).map((model) => ({
        id: model.model_id,
        label: model.label,
        contextWindow: Number(model.context_window),
        maxOutputTokens: Number(model.max_output_tokens),
        defaultTemperature: Number(model.default_temperature),
        capabilities: {
          streaming: intToBool(model.supports_streaming),
          tools: intToBool(model.supports_tools),
          vision: intToBool(model.supports_vision),
        },
        enabled: intToBool(model.enabled),
      })),
    }));
  }

  async getById(id: string): Promise<ProviderConfig | null> {
    const providers = await this.listWithModels();
    return providers.find((provider) => provider.id === id) ?? null;
  }

  /**
   * Upserts one provider plus its model list atomically. This table stores no
   * API key material; only the name of a Worker secret.
   */
  async upsert(config: ProviderConfig): Promise<void> {
    const now = isoNow();
    const statements = [
      this.db
        .prepare(
          `INSERT INTO model_providers
            (id, name, kind, base_url, secret_name, enabled, is_builtin, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name, kind = excluded.kind, base_url = excluded.base_url,
             secret_name = excluded.secret_name, enabled = excluded.enabled,
             is_builtin = excluded.is_builtin, updated_at = excluded.updated_at`,
        )
        .bind(
          config.id,
          config.name,
          config.kind,
          config.baseUrl,
          config.secretName,
          config.enabled ? 1 : 0,
          config.builtin ? 1 : 0,
          now,
          now,
        ),
      this.db.prepare('DELETE FROM model_configs WHERE provider_id = ?').bind(config.id),
    ];
    for (const model of config.models) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO model_configs
              (id, provider_id, model_id, label, context_window, max_output_tokens, default_temperature,
               supports_streaming, supports_tools, supports_vision, enabled, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            newId(),
            config.id,
            model.id,
            model.label,
            model.contextWindow,
            model.maxOutputTokens,
            model.defaultTemperature,
            model.capabilities.streaming ? 1 : 0,
            model.capabilities.tools ? 1 : 0,
            model.capabilities.vision ? 1 : 0,
            model.enabled ? 1 : 0,
            now,
            now,
          ),
      );
    }
    await this.db.batch(statements);
  }

  async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    const result = await this.db
      .prepare('UPDATE model_providers SET enabled = ?, updated_at = ? WHERE id = ?')
      .bind(enabled ? 1 : 0, isoNow(), id)
      .run();
    return Number(result.meta?.changes ?? 0) > 0;
  }
}
