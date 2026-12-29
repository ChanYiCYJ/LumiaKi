import type { Db } from './repository';
import { isoNow } from './repository';

export interface ProviderCredentialRecord {
  providerId: string;
  baseUrl: string;
  secretName: string;
  ciphertext: string;
  iv: string;
  createdAt: string;
  updatedAt: string;
}

interface ProviderCredentialRow {
  provider_id: string;
  base_url: string;
  secret_name: string;
  ciphertext: string;
  iv: string;
  created_at: string;
  updated_at: string;
}

export interface ProviderCredentialWrite {
  providerId: string;
  baseUrl: string;
  secretName: string;
  ciphertext: string;
  iv: string;
}

function mapRow(row: ProviderCredentialRow): ProviderCredentialRecord {
  return {
    providerId: row.provider_id,
    baseUrl: row.base_url,
    secretName: row.secret_name,
    ciphertext: row.ciphertext,
    iv: row.iv,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Stores only encrypted key material. No method here decrypts or returns an
 * API key; decryption is confined to ProviderService.
 */
export class ProviderCredentialRepository {
  constructor(private readonly db: Db) {}

  async getByProviderId(providerId: string): Promise<ProviderCredentialRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM provider_credentials WHERE provider_id = ?')
      .bind(providerId)
      .first<ProviderCredentialRow>();
    return row ? mapRow(row) : null;
  }

  async listAll(): Promise<ProviderCredentialRecord[]> {
    const result = await this.db
      .prepare('SELECT * FROM provider_credentials ORDER BY provider_id ASC')
      .all<ProviderCredentialRow>();
    return (result.results ?? []).map(mapRow);
  }

  async upsert(input: ProviderCredentialWrite): Promise<void> {
    const now = isoNow();
    await this.db
      .prepare(
        `INSERT INTO provider_credentials
          (provider_id, base_url, secret_name, ciphertext, iv, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET
           base_url = excluded.base_url,
           secret_name = excluded.secret_name,
           ciphertext = excluded.ciphertext,
           iv = excluded.iv,
           updated_at = excluded.updated_at`,
      )
      .bind(
        input.providerId,
        input.baseUrl,
        input.secretName,
        input.ciphertext,
        input.iv,
        now,
        now,
      )
      .run();
  }

  async delete(providerId: string): Promise<boolean> {
    const result = await this.db
      .prepare('DELETE FROM provider_credentials WHERE provider_id = ?')
      .bind(providerId)
      .run();
    return Number(result.meta?.changes ?? 0) > 0;
  }
}
