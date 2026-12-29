import { ModelGateway } from '@/ai/providers/model-gateway';
import { SearchGateway } from '@/ai/providers/search-gateway';
import {
  validateProviderBaseUrl,
  providerUpsertSchema,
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
import type { ProviderRepository } from '../db/provider-repository';
import { BadRequestError } from '../http/errors';

export class ProviderService {
  constructor(
    private readonly env: Cloudflare.Env,
    private readonly providers: ProviderRepository,
  ) {}

  private get allowInsecure(): boolean {
    return (
      this.env.ENVIRONMENT !== 'production' &&
      this.env.ALLOW_INSECURE_PROVIDER_URLS === 'true'
    );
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
    return new ModelGateway({
      providers: configs,
      secrets: this.env as unknown as Record<string, unknown>,
      defaultTimeoutMs: 120_000,
    });
  }

  async createSearchGateway(): Promise<SearchGateway> {
    const configs = await this.getProviderConfigs();
    return new SearchGateway({
      providers: configs,
      secrets: this.env as unknown as Record<string, unknown>,
      defaultTimeoutMs: 30_000,
    });
  }

  async listProviderInfos(): Promise<ProviderInfo[]> {
    return (await this.createGateway()).listProviders();
  }

  async listModels(): Promise<AvailableModelInfo[]> {
    return (await this.createGateway()).listModels();
  }

  async listCatalog(): Promise<{ providers: ProviderInfo[]; models: AvailableModelInfo[] }> {
    const gateway = await this.createGateway();
    return { providers: gateway.listProviders(), models: gateway.listModels() };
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
}

export function assertSelection(selection: ModelSelection | undefined): void {
  if (selection?.providerId && !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(selection.providerId)) {
    throw new BadRequestError('providerId 不合法');
  }
  if (selection?.modelId && selection.modelId.length > 160) {
    throw new BadRequestError('modelId 不合法');
  }
}
