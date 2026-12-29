import { AiAbortError, AiCoreError } from './provider-interface';
import { resolveEnvSecret } from './model-config';
import type { ProviderConfig } from '../types/provider';
import type {
  WebSearchAvailability,
  WebSearchPort,
  WebSearchRequest,
  WebSearchResponse,
  WebSearchResult,
} from '../types/search';

export interface SearchGatewayOptions {
  providers: ProviderConfig[];
  /** Usually Cloudflare `env`; only string secret entries are read. */
  secrets: Record<string, unknown>;
  /** Optional server-decrypted keys keyed by Provider id; precedence over env. */
  providerSecrets?: ReadonlyMap<string, string>;
  defaultTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_SEARCH_TIMEOUT_MS = 30_000;
const MAX_RESULTS = 50;
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

function combineSignal(signal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Search request timed out', 'TimeoutError'));
  }, Math.max(1_000, timeoutMs));
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * DeepSeek's official Search API shares the provider base URL and API key:
 * `POST {baseUrl}/tools/search` (baseUrl normally ends with `/v1`).
 */
export function deepSeekSearchEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/tools\/search$/i.test(trimmed)) return trimmed;
  const url = new URL(trimmed);
  const path = url.pathname
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '');
  url.pathname = /\/v1$/i.test(path) ? `${path}/tools/search` : `${path}/v1/tools/search`;
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/+$/, '');
}

function clampText(value: unknown, maxChars: number): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return trimmed.slice(0, maxChars);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function parseSearchResults(raw: unknown, includeContent: boolean): WebSearchResult[] {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { results?: unknown }).results)) {
    throw new AiCoreError('SEARCH_PROTOCOL_ERROR', 'DeepSeek 搜索服务返回了无法识别的响应', {
      status: 502,
    });
  }
  const results: WebSearchResult[] = [];
  for (const item of (raw as { results: unknown[] }).results) {
    if (results.length >= MAX_RESULTS) break;
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const url = clampText(record.url, 2_000);
    if (!isHttpUrl(url)) continue;
    const title = clampText(record.title, 300) || url;
    const snippet = clampText(record.snippet, 2_000);
    const summary = clampText(record.summary, 4_000);
    const content = includeContent ? clampText(record.content, 12_000) : '';
    const siteName = clampText(record.site_name, 120);
    const date = clampText(record.date, 60);
    const authority = finiteNumber(record.authority);
    const rerankScore = finiteNumber(record.rerank_score);
    results.push({
      title,
      url,
      snippet,
      ...(summary ? { summary } : {}),
      ...(content ? { content } : {}),
      ...(siteName ? { siteName } : {}),
      ...(date ? { date } : {}),
      ...(authority !== undefined ? { authority } : {}),
      ...(rerankScore !== undefined ? { rerankScore } : {}),
    });
  }
  return results;
}

function searchHttpError(status: number): AiCoreError {
  const failureCode: Record<number, string> = {
    400: 'SEARCH_BAD_REQUEST',
    401: 'SEARCH_AUTH_FAILED',
    402: 'SEARCH_INSUFFICIENT_BALANCE',
    403: 'SEARCH_AUTH_FAILED',
    408: 'SEARCH_TIMEOUT',
    413: 'SEARCH_QUERY_TOO_LONG',
    429: 'SEARCH_RATE_LIMITED',
  };
  const failureMessage: Record<number, string> = {
    400: 'DeepSeek 搜索请求参数无效',
    401: 'DeepSeek 搜索鉴权失败，请检查 API Key 配置',
    402: 'DeepSeek 账户余额不足，无法使用官方搜索服务',
    403: 'DeepSeek 搜索无权访问，请检查 Provider 与 API Key 配置',
    408: 'DeepSeek 搜索请求超时',
    413: 'DeepSeek 搜索查询内容过长',
    429: 'DeepSeek 搜索请求过于频繁，请稍后重试',
  };
  const statusOut =
    status === 429 ? 429 : status === 402 ? 402 : status === 408 || status === 504 ? 504 : 502;
  return new AiCoreError(
    failureCode[status] ?? 'SEARCH_PROVIDER_ERROR',
    `${failureMessage[status] ?? 'DeepSeek 搜索服务暂时不可用'} (HTTP ${status})`,
    {
      status: statusOut,
      retryable: RETRYABLE_STATUSES.has(status),
      details: { upstreamStatus: status },
    },
  );
}

/**
 * Official DeepSeek Search API gateway. Like ModelGateway it receives provider
 * configuration and Worker secrets from the application layer; it never reads
 * D1, returns API keys or exposes secret values in errors.
 */
export class SearchGateway implements WebSearchPort {
  private readonly providers: ProviderConfig[];
  private readonly secrets: Record<string, unknown>;
  private readonly providerSecrets: ReadonlyMap<string, string>;
  private readonly defaultTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: SearchGatewayOptions) {
    this.providers = options.providers;
    this.secrets = options.secrets;
    this.providerSecrets = options.providerSecrets ?? new Map();
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private resolveApiKey(provider: ProviderConfig): string | undefined {
    const stored = this.providerSecrets.get(provider.id)?.trim();
    if (stored) return stored;
    return resolveEnvSecret(this.secrets, provider.secretName);
  }

  private deepSeekProviders(): ProviderConfig[] {
    return this.providers.filter((provider) => provider.kind === 'deepseek');
  }

  private resolveProvider(): { provider: ProviderConfig; apiKey: string } {
    const deepseek = this.deepSeekProviders();
    if (deepseek.length === 0) {
      throw new AiCoreError('SEARCH_NOT_CONFIGURED', '尚未配置 DeepSeek Provider，无法使用官方搜索。', {
        status: 400,
      });
    }
    const enabled = deepseek.filter((provider) => provider.enabled);
    if (enabled.length === 0) {
      throw new AiCoreError('SEARCH_NOT_CONFIGURED', 'DeepSeek Provider 已禁用，无法使用官方搜索。', {
        status: 400,
      });
    }
    for (const provider of enabled) {
      const apiKey = this.resolveApiKey(provider);
      if (apiKey) return { provider, apiKey };
    }
    throw new AiCoreError(
      'SEARCH_NOT_CONFIGURED',
      `DeepSeek Provider 缺少 API Key: ${enabled[0]!.secretName}`,
      { status: 400 },
    );
  }

  getAvailability(): WebSearchAvailability {
    const deepseek = this.deepSeekProviders();
    if (deepseek.length === 0) {
      return { available: false, reason: '尚未配置 DeepSeek Provider' };
    }
    const enabled = deepseek.filter((provider) => provider.enabled);
    if (enabled.length === 0) {
      const provider = deepseek[0]!;
      return {
        available: false,
        providerId: provider.id,
        providerName: provider.name,
        reason: 'DeepSeek Provider 已禁用',
      };
    }
    for (const provider of enabled) {
      if (this.resolveApiKey(provider)) {
        return {
          available: true,
          providerId: provider.id,
          providerName: provider.name,
        };
      }
    }
    const provider = enabled[0]!;
    return {
      available: false,
      providerId: provider.id,
      providerName: provider.name,
      reason: `缺少 API Key: ${provider.secretName}`,
    };
  }

  async search(input: WebSearchRequest): Promise<WebSearchResponse> {
    const query = typeof input.query === 'string' ? input.query.trim() : '';
    if (!query) {
      throw new AiCoreError('SEARCH_BAD_REQUEST', '搜索查询不能为空', { status: 400 });
    }
    if (query.length > 10_000) {
      throw new AiCoreError('SEARCH_BAD_REQUEST', '搜索查询不能超过 10000 个字符', { status: 400 });
    }
    const count = Math.min(MAX_RESULTS, Math.max(1, Math.trunc(input.count ?? 10)));
    const needContent = input.needContent === true;
    const { provider, apiKey } = this.resolveProvider();
    if (input.signal?.aborted) throw new AiAbortError();

    const timeoutMs = this.defaultTimeoutMs;
    const combined = combineSignal(input.signal, timeoutMs);
    const endpoint = deepSeekSearchEndpoint(provider.baseUrl);
    try {
      let response: Response;
      try {
        response = await this.fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            type: 'text',
            query,
            count,
            need_content: needContent,
          }),
          signal: combined.signal,
        });
      } catch (error) {
        if (combined.didTimeout()) {
          throw new AiCoreError('SEARCH_TIMEOUT', `DeepSeek 搜索请求超时（${timeoutMs}ms）`, {
            status: 504,
            retryable: true,
            cause: error,
          });
        }
        if (input.signal?.aborted) throw new AiAbortError();
        throw new AiCoreError('SEARCH_UNREACHABLE', '无法连接 DeepSeek 搜索服务', {
          status: 502,
          retryable: true,
          cause: error,
        });
      }
      if (!response.ok) {
        throw searchHttpError(response.status);
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch (error) {
        if (combined.didTimeout()) {
          throw new AiCoreError('SEARCH_TIMEOUT', `DeepSeek 搜索请求超时（${timeoutMs}ms）`, {
            status: 504,
            retryable: true,
            cause: error,
          });
        }
        if (input.signal?.aborted) throw new AiAbortError();
        throw new AiCoreError('SEARCH_PROTOCOL_ERROR', 'DeepSeek 搜索服务返回了非 JSON 响应', {
          status: 502,
          cause: error,
        });
      }
      return {
        query,
        providerId: provider.id,
        providerName: provider.name,
        results: parseSearchResults(payload, needContent),
      };
    } finally {
      combined.cleanup();
    }
  }
}
