import {
  AiAbortError,
  AiCoreError,
  type ModelClient,
  type ModelClientFactory,
} from './provider-interface';
import { OpenAICompatibleClient } from './openai-compatible';
import { resolveEnvSecret } from './model-config';
import type {
  AvailableModelInfo,
  GatewayStreamEvent,
  GatewayStreamRequest,
  ModelConfig,
  ModelSelection,
  ModelUsage,
  ProviderConfig,
  ProviderInfo,
  ResolvedModel,
} from '../types/provider';

export interface ModelGatewayOptions {
  providers: ProviderConfig[];
  /** Usually Cloudflare `env`; only string secret entries are read. */
  secrets: Record<string, unknown>;
  /**
   * Optional server-decrypted keys keyed by Provider id. When present they take
   * precedence over the environment secret for that Provider; values are never
   * copied into provider info, logs, or responses.
   */
  providerSecrets?: ReadonlyMap<string, string>;
  defaultTimeoutMs?: number;
  clientFactory?: ModelClientFactory;
}

const ZERO_USAGE: ModelUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  totalTokens: 0,
};

/**
 * Unified provider gateway. AI Core code calls this; it never reads D1 or
 * touches browser-visible configuration. Provider configurations are injected
 * by the application layer, while secrets are resolved inside the Worker.
 */
export class ModelGateway {
  private readonly providers: ProviderConfig[];
  private readonly secrets: Record<string, unknown>;
  private readonly providerSecrets: ReadonlyMap<string, string>;
  private readonly defaultTimeoutMs: number;
  private readonly clientFactory: ModelClientFactory;

  constructor(options: ModelGatewayOptions) {
    this.providers = options.providers;
    this.secrets = options.secrets;
    this.providerSecrets = options.providerSecrets ?? new Map();
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 120_000;
    this.clientFactory = options.clientFactory ?? (() => new OpenAICompatibleClient());
  }

  private resolveApiKey(provider: ProviderConfig): string | undefined {
    const stored = this.providerSecrets.get(provider.id)?.trim();
    if (stored) return stored;
    return resolveEnvSecret(this.secrets, provider.secretName);
  }

  listProviders(): ProviderInfo[] {
    return this.providers.map((provider) => {
      const hasApiKey = this.resolveApiKey(provider) !== undefined;
      let unavailableReason: string | undefined;
      if (!provider.enabled) unavailableReason = 'Provider 已禁用';
      else if (!hasApiKey) unavailableReason = `缺少 API Key: ${provider.secretName}`;
      return {
        id: provider.id,
        name: provider.name,
        kind: provider.kind,
        baseUrl: provider.baseUrl,
        secretName: provider.secretName,
        enabled: provider.enabled,
        builtin: provider.builtin,
        hasApiKey,
        models: provider.models.map((item) => ({
          ...item,
          capabilities: { ...item.capabilities },
        })),
        ...(unavailableReason ? { unavailableReason } : {}),
      };
    });
  }

  listModels(): AvailableModelInfo[] {
    const out: AvailableModelInfo[] = [];
    for (const provider of this.providers) {
      const hasApiKey = this.resolveApiKey(provider) !== undefined;
      for (const model of provider.models) {
        let unavailableReason: string | undefined;
        if (!provider.enabled) unavailableReason = 'Provider 已禁用';
        else if (!hasApiKey) unavailableReason = `缺少 API Key: ${provider.secretName}`;
        else if (!model.enabled) unavailableReason = '模型已禁用';
        else if (!model.capabilities.streaming) unavailableReason = '模型不支持流式输出';
        out.push({
          providerId: provider.id,
          providerName: provider.name,
          kind: provider.kind,
          modelId: model.id,
          label: model.label,
          contextWindow: model.contextWindow,
          maxOutputTokens: model.maxOutputTokens,
          capabilities: { ...model.capabilities },
          available: unavailableReason === undefined,
          ...(unavailableReason ? { unavailableReason } : {}),
        });
      }
    }
    return out.sort((a, b) => {
      if (a.available !== b.available) return a.available ? -1 : 1;
      return `${a.providerId}/${a.modelId}`.localeCompare(`${b.providerId}/${b.modelId}`);
    });
  }

  resolveModel(selection?: ModelSelection): ResolvedModel {
    const requestedProvider = selection?.providerId?.trim();
    const requestedModel = selection?.modelId?.trim();
    const candidates = requestedProvider
      ? this.providers.filter((provider) => provider.id === requestedProvider)
      : this.providers;

    if (requestedProvider && candidates.length === 0) {
      throw new AiCoreError('MODEL_NOT_FOUND', `未找到 Provider: ${requestedProvider}`, {
        status: 400,
      });
    }

    for (const provider of candidates) {
      if (!provider.enabled) continue;
      if (requestedModel && provider.id !== requestedProvider) {
        // A bare model id may live under any provider, but only when its
        // provider id matches a configured provider. Prefer explicit provider.
      }
      const apiKey = this.resolveApiKey(provider);
      if (!apiKey) continue;
      for (const model of provider.models) {
        if (!model.enabled) continue;
        if (requestedModel && model.id !== requestedModel) continue;
        if (!model.capabilities.streaming) continue;
        return {
          provider: {
            id: provider.id,
            name: provider.name,
            kind: provider.kind,
            baseUrl: provider.baseUrl,
          },
          model,
          apiKey,
        };
      }
    }

    if (requestedProvider || requestedModel) {
      throw new AiCoreError(
        'MODEL_NOT_CONFIGURED',
        '请求的模型不可用：Provider 被禁用、模型不存在，或缺少对应的 API Key。',
        { status: 400 },
      );
    }
    throw new AiCoreError(
      'MODEL_NOT_CONFIGURED',
      '尚未配置可用的模型 Provider。请在管理员设置中配置 Provider，并在后台保存 API Key（服务端加密）或通过 wrangler secret put / .dev.vars 提供 Worker Secret。',
      { status: 400 },
    );
  }

  resolveSelection(selection?: ModelSelection): { providerId: string; modelId: string; model: ModelConfig } {
    const resolved = this.resolveModel(selection);
    return {
      providerId: resolved.provider.id,
      modelId: resolved.model.id,
      model: resolved.model,
    };
  }

  async *streamChat(request: GatewayStreamRequest): AsyncIterable<GatewayStreamEvent> {
    const resolved = this.resolveModel(request.selection);
    yield* this.streamResolved(resolved, request);
  }

  async *streamResolved(
    resolved: ResolvedModel,
    request: Omit<GatewayStreamRequest, 'selection'>,
  ): AsyncIterable<GatewayStreamEvent> {
    const client: ModelClient = this.clientFactory();
    const tools = resolved.model.capabilities.tools ? request.tools : undefined;
    try {
      yield* client.stream({
        apiKey: resolved.apiKey,
        baseUrl: resolved.provider.baseUrl,
        model: resolved.model.id,
        messages: request.messages,
        tools,
        temperature: request.temperature ?? resolved.model.defaultTemperature,
        maxOutputTokens: request.maxOutputTokens ?? resolved.model.maxOutputTokens,
        signal: request.signal,
        timeoutMs: request.timeoutMs ?? this.defaultTimeoutMs,
      });
    } catch (error) {
      if (request.signal?.aborted) throw new AiAbortError();
      if (error instanceof AiAbortError || error instanceof AiCoreError) throw error;
      throw new AiCoreError('PROVIDER_ERROR', '调用模型服务时发生未知错误', {
        status: 502,
        retryable: true,
        cause: error,
      });
    }
  }

  /**
   * Convenience helper for non-agent generators. Aggregates text deltas and
   * tool call deltas; it is not a fake fallback and always performs a real
   * provider request.
   */
  async completeChat(
    request: Omit<GatewayStreamRequest, 'signal'> & { signal?: AbortSignal },
    options: { onDelta?: (text: string) => void } = {},
  ): Promise<{
    content: string;
    thinking: string;
    usage: ModelUsage;
    finishReason: string | null;
    toolCalls: Array<{ index: number; id: string; name: string; arguments: string }>;
  }> {
    let content = '';
    let thinking = '';
    let usage = { ...ZERO_USAGE };
    let finishReason: string | null = null;
    const toolCalls = new Map<number, { index: number; id: string; name: string; arguments: string }>();

    for await (const event of this.streamChat(request)) {
      if (event.type === 'text_delta') {
        content += event.text;
        options.onDelta?.(event.text);
      }
      else if (event.type === 'thinking_delta') thinking += event.text;
      else if (event.type === 'usage') usage = event.usage;
      else if (event.type === 'finish') finishReason = event.finishReason;
      else if (event.type === 'tool_call_delta') {
        const existing = toolCalls.get(event.index) ?? {
          index: event.index,
          id: '',
          name: '',
          arguments: '',
        };
        if (event.id) existing.id = event.id;
        if (event.name) existing.name = event.name;
        existing.arguments += event.argumentsDelta;
        toolCalls.set(event.index, existing);
      }
    }
    return {
      content,
      thinking,
      usage,
      finishReason,
      toolCalls: [...toolCalls.values()].sort((a, b) => a.index - b.index),
    };
  }
}
