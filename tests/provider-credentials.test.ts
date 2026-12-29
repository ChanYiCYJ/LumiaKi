import { describe, expect, it } from 'vitest';
import { TestD1 } from './helpers/sqlite-d1';
import { ProviderRepository } from '@/server/db/provider-repository';
import { ProviderCredentialRepository } from '@/server/db/provider-credential-repository';
import { ProviderService } from '@/server/services/provider-service';
import {
  decryptProviderApiKey,
  encryptProviderApiKey,
  parseProviderCredentialKey,
  providerCredentialKeyStatus,
} from '@/server/services/provider-credentials';

const MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
const OTHER_MASTER_KEY = Buffer.alloc(32, 9).toString('base64');

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

function makeEnv(db: D1Database, overrides: Record<string, unknown> = {}): Cloudflare.Env {
  return {
    DB: db,
    ENVIRONMENT: 'development',
    ALLOW_INSECURE_PROVIDER_URLS: 'true',
    SITE_NAME: 'Lumiaki Test',
    SITE_URL: 'https://example.com',
    ...overrides,
  } as unknown as Cloudflare.Env;
}

const providerInput = {
  id: 'local-key-test',
  name: 'Local Key Test',
  kind: 'openai-compatible',
  baseUrl: 'https://api.example.com/v1',
  secretName: 'LOCAL_TEST_API_KEY',
  enabled: true,
  models: [
    {
      id: 'test-model',
      label: 'Test Model',
      contextWindow: 8_000,
      maxOutputTokens: 1_000,
      defaultTemperature: 0.2,
      capabilities: { streaming: true, tools: true, vision: false },
      enabled: true,
    },
  ],
};

function serviceFor(db: TestD1, overrides: Record<string, unknown> = {}): ProviderService {
  const d1 = asD1(db);
  return new ProviderService(makeEnv(d1, overrides), new ProviderRepository(d1));
}

describe('Provider credential encryption', () => {
  it('accepts 32-byte base64, base64url and 64-char hex master keys and rejects weak values', () => {
    expect(providerCredentialKeyStatus(MASTER_KEY)).toBe('ready');
    expect(providerCredentialKeyStatus(MASTER_KEY.replace(/\+/g, '-').replace(/\//g, '_'))).toBe(
      'ready',
    );
    expect(providerCredentialKeyStatus(Buffer.alloc(32, 7).toString('hex'))).toBe('ready');
    expect(providerCredentialKeyStatus(undefined)).toBe('missing');
    expect(providerCredentialKeyStatus('too-short')).toBe('invalid');
    expect(parseProviderCredentialKey('x'.repeat(86))).toBeNull();
  });

  it('binds ciphertext to Provider, base URL and secret name', async () => {
    const binding = {
      providerId: 'p1',
      baseUrl: 'https://api.example.com/v1',
      secretName: 'P1_API_KEY',
    };
    const encrypted = await encryptProviderApiKey(MASTER_KEY, 'sk-binding-secret', binding);
    expect(encrypted.ciphertext).not.toContain('sk-binding-secret');
    await expect(
      decryptProviderApiKey(MASTER_KEY, encrypted, binding),
    ).resolves.toBe('sk-binding-secret');
    await expect(
      decryptProviderApiKey(MASTER_KEY, encrypted, {
        ...binding,
        baseUrl: 'https://attacker.example.com/v1',
      }),
    ).resolves.toBeNull();
    await expect(
      decryptProviderApiKey(OTHER_MASTER_KEY, encrypted, binding),
    ).resolves.toBeNull();
  });
});

describe('Provider key storage service', () => {
  it('requires the master key and keeps an env key as the fallback', async () => {
    const db = new TestD1();
    const withoutMaster = serviceFor(db, { LOCAL_TEST_API_KEY: 'env-key-value' });
    await withoutMaster.upsertProvider(providerInput);
    expect(withoutMaster.credentialStorageStatus()).toEqual({
      available: false,
      reason: 'missing',
    });
    await expect(
      withoutMaster.setCredential(providerInput.id, 'sk-admin-secret-value'),
    ).rejects.toMatchObject({ code: 'PROVIDER_KEY_ENCRYPTION_UNAVAILABLE' });

    const service = serviceFor(db, {
      CREDENTIALS_ENCRYPTION_KEY: MASTER_KEY,
      LOCAL_TEST_API_KEY: 'env-key-value',
    });
    const saved = await service.setCredential(providerInput.id, 'sk-admin-secret-value');
    expect(saved).toMatchObject({
      hasApiKey: true,
      credentialSource: 'database',
      storedCredentialStatus: 'active',
    });
    expect(JSON.stringify(saved)).not.toContain('sk-admin-secret-value');

    const resolved = (await service.createGateway()).resolveModel({
      providerId: providerInput.id,
      modelId: 'test-model',
    });
    expect(resolved.apiKey).toBe('sk-admin-secret-value');

    const removed = await service.removeCredential(providerInput.id);
    expect(removed).toMatchObject({
      hasApiKey: true,
      credentialSource: 'environment',
      storedCredentialStatus: 'none',
    });
    const fallback = (await service.createGateway()).resolveModel({
      providerId: providerInput.id,
      modelId: 'test-model',
    });
    expect(fallback.apiKey).toBe('env-key-value');
  });

  it('stores only ciphertext, never returns the key, and supports key rotation', async () => {
    const db = new TestD1();
    const service = serviceFor(db, { CREDENTIALS_ENCRYPTION_KEY: MASTER_KEY });
    await service.upsertProvider(providerInput);
    const firstKey = 'sk-first-secret-value';
    const secondKey = 'sk-second-secret-value';
    await service.setCredential(providerInput.id, firstKey);
    await service.setCredential(providerInput.id, secondKey);

    const row = db.database
      .prepare('SELECT * FROM provider_credentials WHERE provider_id = ?')
      .get(providerInput.id) as {
      ciphertext: string;
      iv: string;
      base_url: string;
      secret_name: string;
    };
    expect(row.base_url).toBe(providerInput.baseUrl);
    expect(row.secret_name).toBe(providerInput.secretName);
    expect(row.ciphertext).not.toContain(firstKey);
    expect(row.ciphertext).not.toContain(secondKey);
    expect(row.iv).toBeTruthy();

    const allText = JSON.stringify(db.database.prepare('SELECT * FROM provider_credentials').all());
    expect(allText).not.toContain(firstKey);
    expect(allText).not.toContain(secondKey);
    expect(allText).not.toContain(MASTER_KEY);

    const gateway = await service.createGateway();
    expect(
      gateway.resolveModel({ providerId: providerInput.id, modelId: 'test-model' }).apiKey,
    ).toBe(secondKey);
  });

  it('invalidates a saved key when the base URL or secret name changes', async () => {
    const db = new TestD1();
    const service = serviceFor(db, { CREDENTIALS_ENCRYPTION_KEY: MASTER_KEY });
    await service.upsertProvider(providerInput);
    await service.setCredential(providerInput.id, 'sk-bound-secret-value');

    const moved = await service.upsertProvider({
      ...providerInput,
      baseUrl: 'https://new-api.example.com/v1',
    });
    expect(moved).toMatchObject({
      hasApiKey: false,
      credentialSource: 'none',
      storedCredentialStatus: 'stale',
    });
    const gateway = await service.createGateway();
    expect(() => gateway.resolveModel({ providerId: providerInput.id })).toThrow(/不可用/);

    const renamedSecret = await service.upsertProvider({
      ...providerInput,
      secretName: 'LOCAL_TEST_API_KEY_V2',
    });
    expect(renamedSecret).toMatchObject({
      hasApiKey: false,
      credentialSource: 'none',
      storedCredentialStatus: 'stale',
    });
  });

  it('reports a saved key as locked after the master key changes or ciphertext is tampered with', async () => {
    const db = new TestD1();
    const service = serviceFor(db, { CREDENTIALS_ENCRYPTION_KEY: MASTER_KEY });
    await service.upsertProvider(providerInput);
    await service.setCredential(providerInput.id, 'sk-locked-secret-value');

    const wrongMaster = serviceFor(db, { CREDENTIALS_ENCRYPTION_KEY: OTHER_MASTER_KEY });
    expect(await wrongMaster.getProviderInfo(providerInput.id)).toMatchObject({
      hasApiKey: false,
      credentialSource: 'none',
      storedCredentialStatus: 'locked',
    });
    expect(JSON.stringify(await wrongMaster.listProviderInfos())).not.toContain(
      'sk-locked-secret-value',
    );

    db.database
      .prepare('UPDATE provider_credentials SET ciphertext = ? WHERE provider_id = ?')
      .run('AAAA', providerInput.id);
    expect(await service.getProviderInfo(providerInput.id)).toMatchObject({
      hasApiKey: false,
      storedCredentialStatus: 'locked',
    });
  });

  it('isolates keys for two providers that share an environment secret name', async () => {
    const db = new TestD1();
    const service = serviceFor(db, { CREDENTIALS_ENCRYPTION_KEY: MASTER_KEY });
    const secondInput = {
      ...providerInput,
      id: 'second-key-test',
      name: 'Second Key Test',
      baseUrl: 'https://second.example.com/v1',
      models: providerInput.models.map((model) => ({ ...model, id: 'second-model' })),
    };
    await service.upsertProvider(providerInput);
    await service.upsertProvider(secondInput);
    await service.setCredential(providerInput.id, 'sk-first-provider-key');
    await service.setCredential(secondInput.id, 'sk-second-provider-key');

    const gateway = await service.createGateway();
    expect(
      gateway.resolveModel({ providerId: providerInput.id, modelId: 'test-model' }).apiKey,
    ).toBe('sk-first-provider-key');
    expect(
      gateway.resolveModel({ providerId: secondInput.id, modelId: 'second-model' }).apiKey,
    ).toBe('sk-second-provider-key');
  });

  it('uses a saved key for built-in Providers and the DeepSeek search gateway', async () => {
    const db = new TestD1();
    const service = serviceFor(db, { CREDENTIALS_ENCRYPTION_KEY: MASTER_KEY });
    const info = await service.setCredential('deepseek', 'sk-deepseek-admin-key');
    expect(info).toMatchObject({
      id: 'deepseek',
      hasApiKey: true,
      credentialSource: 'database',
      storedCredentialStatus: 'active',
    });
    expect(JSON.stringify(info)).not.toContain('sk-deepseek-admin-key');
    expect((await service.createSearchGateway()).getAvailability()).toMatchObject({
      available: true,
      providerId: 'deepseek',
    });

    const rows = await new ProviderCredentialRepository(asD1(db)).listAll();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.providerId).toBe('deepseek');
  });

  it('rejects keys outside the allowed length range', async () => {
    const db = new TestD1();
    const service = serviceFor(db, { CREDENTIALS_ENCRYPTION_KEY: MASTER_KEY });
    await service.upsertProvider(providerInput);
    await expect(service.setCredential(providerInput.id, 'short')).rejects.toThrow(/长度/);
    await expect(service.setCredential(providerInput.id, 'x'.repeat(513))).rejects.toThrow(/长度/);
    await expect(service.setCredential('missing-provider', 'sk-valid-looking')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
