import { ModelGateway } from '@/ai/providers/model-gateway';
import { SearchGateway } from '@/ai/providers/search-gateway';
import {
  validateProviderBaseUrl,
  providerUpsertSchema,
  resolveEnvSecret,
} from '@/ai/providers/model-config';
import {
  builtinProviderConfigs,
  mergeProviderConfigs,
} from '@/ai/providers/provider-registry';
import type {
  AvailableModelInfo,
  ModelSelection,
  ProviderConfig,
  ProviderInfo,
} from '@/ai/types/provider';
import {
  ProviderCredentialRepository,
  type ProviderCredentialRecord,
} from '../db/provider-credential-repository';
import type { ProviderRepository } from '../db/provider-repository';
import { AppError, BadRequestError, NotFoundError } from '../http/errors';
import {
  decryptProviderApiKey,
  encryptProviderApiKey,
  PROVIDER_CREDENTIAL_KEY_ENV,
  providerCredentialKeyStatus,
} from './provider-credentials';

type StoredCredentialState =
  | { status: 'none' }
  | { status: 'active'; apiKey: string }
  | { status: 'locked' }
  | { status: 'stale' };

export interface ProviderCredentialStorageStatus {
  available: boolean;
  reason?: 'missing' | 'invalid';
}

export class ProviderService {
  private readonly credentials: ProviderCredentialRepository;

  constructor(
    private readonly env: Cloudflare.Env,
    private readonly providers: ProviderRepository,
    credentials?: ProviderCredentialRepository,
  ) {
    this.credentials = credentials ?? new ProviderCredentialRepository(env.DB);
  }

  private get allowInsecure(): boolean {
    return (
      this.env.ENVIRONMENT !== 'production' &&
      this.env.ALLOW_INSECURE_PROVIDER_URLS === 'true'
    );
  }

  private get encryptionKey(): string | undefined {
    const value = this.env.CREDENTIALS_ENCRYPTION_KEY;
    return typeof value === 'string' ? value : undefined;
  }

  credentialStorageStatus(): ProviderCredentialStorageStatus {
    const status = providerCredentialKeyStatus(this.encryptionKey);
    return status === 'ready'
      ? { available: true }
      : { available: false, reason: status };
  }

  private requireEncryptionKey(): string {
    const status = providerCredentialKeyStatus(this.encryptionKey);
    if (status !== 'ready' || !this.encryptionKey) {
      throw new AppError(
        503,
        'PROVIDER_KEY_ENCRYPTION_UNAVAILABLE',
        `后台保存 API Key 需要 Worker Secret ${PROVIDER_CREDENTIAL_KEY_ENV}（32 字节 base64 或 64 位 hex）；也可以继续使用 Worker Secret 方式配置。`,
      );
    }
    return this.encryptionKey;
  }

  /**
   * A saved key is usable only while its Provider id, base URL and secret name
   * still match the encryption binding. Changing the endpoint therefore forces
   * the administrator to re-enter the key instead of silently sending it to a
   * different host.
   */
  private async resolveCredentialStates(
    configs: ProviderConfig[],
  ): Promise<Map<string, StoredCredentialState>> {
    const rows = await this.credentials.listAll();
    const byProvider = new Map<string, ProviderCredentialRecord>(
      rows.map((row) => [row.providerId, row]),
    );
    const rawKey = this.encryptionKey;
    const encryptionReady = providerCredentialKeyStatus(rawKey) === 'ready';
    const states = new Map<string, StoredCredentialState>();
    for (const provider of configs) {
      const row = byProvider.get(provider.id);
      if (!row) {
        states.set(provider.id, { status: 'none' });
        continue;
      }
      if (row.baseUrl !== provider.baseUrl || row.secretName !== provider.secretName) {
        states.set(provider.id, { status: 'stale' });
        continue;
      }
      if (!encryptionReady || !rawKey) {
        states.set(provider.id, { status: 'locked' });
        continue;
      }
      const apiKey = await decryptProviderApiKey(
        rawKey,
        { ciphertext: row.ciphertext, iv: row.iv },
        {
          providerId: provider.id,
          baseUrl: provider.baseUrl,
          secretName: provider.secretName,
        },
      );
      states.set(provider.id, apiKey ? { status: 'active', apiKey } : { status: 'locked' });
    }
    return states;
  }

  private providerSecretsFrom(
    states: Map<string, StoredCredentialState>,
  ): Map<string, string> {
    const secrets = new Map<string, string>();
    for (const [providerId, state] of states) {
      if (state.status === 'active') secrets.set(providerId, state.apiKey);
    }
    return secrets;
  }

  private decorateInfos(
    infos: ProviderInfo[],
    states: Map<string, StoredCredentialState>,
  ): ProviderInfo[] {
    const env = this.env as unknown as Record<string, unknown>;
    return infos.map((info) => {
      const state = states.get(info.id) ?? { status: 'none' };
      const hasEnvKey = resolveEnvSecret(env, info.secretName) !== undefined;
      const credentialSource: ProviderInfo['credentialSource'] =
        state.status === 'active' ? 'database' : hasEnvKey ? 'environment' : 'none';
      return {
        ...info,
        credentialSource,
        storedCredentialStatus: state.status,
      };
    });
  }

  async getProviderConfigs(): Promise<ProviderConfig[]> {
    const builtins = builtinProviderConfigs();
    const stored = await this.providers.listWithModels();
    const validated: ProviderConfig[] = [];
    for (const provider of stored) {
      let baseUrl: string;
      try {
        baseUrl = validateProviderBaseUrl(provider.baseUrl, { allowInsecure: this.allowInsecure });
      } catch (error) {
        // A previously saved dev-only HTTP provider must not become an SSRF or
        // insecure transport in production. Fail visibly rather than silently
        // using a broken/insecure configuration.
        throw new BadRequestError(
          `Provider ${provider.id} 的 baseUrl 在当前环境不合法: ${(error as Error).message}`,
        );
      }
      validated.push({
        ...provider,
        baseUrl,
        models: provider.models.map((model) => ({ ...model, capabilities: { ...model.capabilities } })),
      });
    }
    return mergeProviderConfigs(builtins, validated);
  }

  async createGateway(): Promise<ModelGateway> {
    const configs = await this.getProviderConfigs();
    const states = await this.resolveCredentialStates(configs);
    return new ModelGateway({
      providers: configs,
      secrets: this.env as unknown as Record<string, unknown>,
      providerSecrets: this.providerSecretsFrom(states),
      defaultTimeoutMs: 120_000,
    });
  }

  async createSearchGateway(): Promise<SearchGateway> {
    const configs = await this.getProviderConfigs();
    const states = await this.resolveCredentialStates(configs);
    return new SearchGateway({
      providers: configs,
      secrets: this.env as unknown as Record<string, unknown>,
      providerSecrets: this.providerSecretsFrom(states),
      defaultTimeoutMs: 30_000,
    });
  }

  async listProviderInfos(): Promise<ProviderInfo[]> {
    const configs = await this.getProviderConfigs();
    const states = await this.resolveCredentialStates(configs);
    const gateway = new ModelGateway({
      providers: configs,
      secrets: this.env as unknown as Record<string, unknown>,
      providerSecrets: this.providerSecretsFrom(states),
      defaultTimeoutMs: 120_000,
    });
    return this.decorateInfos(gateway.listProviders(), states);
  }

  async listModels(): Promise<AvailableModelInfo[]> {
    return (await this.createGateway()).listModels();
  }

  async listCatalog(): Promise<{ providers: ProviderInfo[]; models: AvailableModelInfo[] }> {
    const configs = await this.getProviderConfigs();
    const states = await this.resolveCredentialStates(configs);
    const gateway = new ModelGateway({
      providers: configs,
      secrets: this.env as unknown as Record<string, unknown>,
      providerSecrets: this.providerSecretsFrom(states),
      defaultTimeoutMs: 120_000,
    });
    return {
      providers: this.decorateInfos(gateway.listProviders(), states),
      models: gateway.listModels(),
    };
  }

  async getProviderInfo(id: string): Promise<ProviderInfo | null> {
    return (await this.listProviderInfos()).find((provider) => provider.id === id) ?? null;
  }

  async upsertProvider(input: unknown): Promise<ProviderInfo> {
    const parsed = providerUpsertSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestError('Provider 配置校验失败', parsed.error.issues);
    }
    let baseUrl: string;
    try {
      baseUrl = validateProviderBaseUrl(parsed.data.baseUrl, { allowInsecure: this.allowInsecure });
    } catch (error) {
      throw new BadRequestError((error as Error).message);
    }
    const existing = await this.providers.getById(parsed.data.id);
    const builtin =
      existing?.builtin === true ||
      builtinProviderConfigs().some((provider) => provider.id === parsed.data.id);
    const config: ProviderConfig = {
      id: parsed.data.id,
      name: parsed.data.name,
      kind: parsed.data.kind,
      baseUrl,
      secretName: parsed.data.secretName,
      enabled: parsed.data.enabled,
      builtin,
      models: parsed.data.models.map((model) => ({
        id: model.id,
        label: model.label,
        contextWindow: model.contextWindow,
        maxOutputTokens: model.maxOutputTokens,
        defaultTemperature: model.defaultTemperature,
        capabilities: { ...model.capabilities },
        enabled: model.enabled,
      })),
    };
    await this.providers.upsert(config);
    const info = await this.getProviderInfo(config.id);
    if (!info) throw new BadRequestError('Provider 保存后无法读取');
    return info;
  }

  async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    return this.providers.setEnabled(id, enabled);
  }

  /**
   * Encrypts and stores an API key for one Provider. The value is never
   * returned, logged or added to audit metadata.
   */
  async setCredential(providerId: string, apiKey: string): Promise<ProviderInfo> {
    const trimmed = apiKey.trim();
    if (trimmed.length < 8 || trimmed.length > 512) {
      throw new BadRequestError('API Key 长度需在 8 到 512 个字符之间');
    }
    const config = (await this.getProviderConfigs()).find((provider) => provider.id === providerId);
    if (!config) throw new NotFoundError('Provider 不存在');
    const encryptionKey = this.requireEncryptionKey();
    const encrypted = await encryptProviderApiKey(encryptionKey, trimmed, {
      providerId: config.id,
      baseUrl: config.baseUrl,
      secretName: config.secretName,
    });
    await this.credentials.upsert({
      providerId: config.id,
      baseUrl: config.baseUrl,
      secretName: config.secretName,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
    });
    const info = await this.getProviderInfo(config.id);
    if (!info) throw new NotFoundError('Provider 不存在');
    return info;
  }

  async removeCredential(providerId: string): Promise<ProviderInfo> {
    const existing = await this.getProviderInfo(providerId);
    if (!existing) throw new NotFoundError('Provider 不存在');
    await this.credentials.delete(providerId);
    const info = await this.getProviderInfo(providerId);
    if (!info) throw new NotFoundError('Provider 不存在');
    return info;
  }
}

export function assertSelection(selection: ModelSelection | undefined): void {
  if (selection?.providerId && !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(selection.providerId)) {
    throw new BadRequestError('providerId 不合法');
  }
  if (selection?.modelId && selection.modelId.length > 160) {
    throw new BadRequestError('modelId 不合法');
  }
}
