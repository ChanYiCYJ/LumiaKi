import { describe, expect, it } from 'vitest';
import {
  SearchGateway,
  deepSeekSearchEndpoint,
} from '@/ai/providers/search-gateway';
import { AiAbortError, AiCoreError } from '@/ai/providers/provider-interface';
import type { ProviderConfig } from '@/ai/types/provider';

const SECRET = 'sk-deepseek-super-secret';

function deepseekProvider(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id: 'deepseek',
    name: 'DeepSeek',
    kind: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    secretName: 'DEEPSEEK_API_KEY',
    enabled: true,
    builtin: true,
    models: [],
    ...overrides,
  };
}

function jsonFetch(
  status: number,
  payload: unknown,
  calls?: Array<{ url: string; init: RequestInit }>,
): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    calls?.push({ url: String(input), init: init ?? {} });
    return Promise.resolve(
      new Response(typeof payload === 'string' ? payload : JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  }) as typeof fetch;
}

describe('DeepSeek official Search endpoint derivation', () => {
  it('derives /tools/search from provider base URLs', () => {
    expect(deepSeekSearchEndpoint('https://api.deepseek.com/v1')).toBe(
      'https://api.deepseek.com/v1/tools/search',
    );
    expect(deepSeekSearchEndpoint('https://api.deepseek.com/v1/')).toBe(
      'https://api.deepseek.com/v1/tools/search',
    );
    expect(deepSeekSearchEndpoint('https://api.deepseek.com')).toBe(
      'https://api.deepseek.com/v1/tools/search',
    );
    expect(deepSeekSearchEndpoint('https://api.deepseek.com/v1/chat/completions')).toBe(
      'https://api.deepseek.com/v1/tools/search',
    );
    expect(deepSeekSearchEndpoint('https://gateway.example.com/deepseek/v1')).toBe(
      'https://gateway.example.com/deepseek/v1/tools/search',
    );
    expect(deepSeekSearchEndpoint('https://api.deepseek.com/v1/tools/search/')).toBe(
      'https://api.deepseek.com/v1/tools/search',
    );
  });
});

describe('SearchGateway availability', () => {
  it('requires an enabled DeepSeek provider and a resolvable Worker Secret', () => {
    const openai: ProviderConfig = deepseekProvider({
      id: 'openai',
      name: 'OpenAI',
      kind: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      secretName: 'OPENAI_API_KEY',
    });
    const none = new SearchGateway({
      providers: [openai],
      secrets: { DEEPSEEK_API_KEY: SECRET },
    });
    expect(none.getAvailability()).toEqual({
      available: false,
      reason: '尚未配置 DeepSeek Provider',
    });

    const disabled = new SearchGateway({
      providers: [deepseekProvider({ enabled: false })],
      secrets: { DEEPSEEK_API_KEY: SECRET },
    });
    const disabledState = disabled.getAvailability();
    expect(disabledState.available).toBe(false);
    expect(disabledState.reason).toContain('已禁用');

    const missingSecret = new SearchGateway({
      providers: [deepseekProvider()],
      secrets: {},
    });
    const missingState = missingSecret.getAvailability();
    expect(missingState.available).toBe(false);
    expect(missingState.reason).toContain('DEEPSEEK_API_KEY');
    expect(JSON.stringify(missingState)).not.toContain(SECRET);

    const available = new SearchGateway({
      providers: [deepseekProvider()],
      secrets: { DEEPSEEK_API_KEY: SECRET },
    });
    const ready = available.getAvailability();
    expect(ready).toEqual({
      available: true,
      providerId: 'deepseek',
      providerName: 'DeepSeek',
    });
    expect(JSON.stringify(ready)).not.toContain(SECRET);
  });

  it('picks an enabled DeepSeek provider with a key when multiple are configured', () => {
    const gateway = new SearchGateway({
      providers: [
        deepseekProvider({ id: 'deepseek-disabled', name: 'Disabled', enabled: false }),
        deepseekProvider({
          id: 'deepseek-nokey',
          name: 'No key',
          secretName: 'MISSING_KEY',
        }),
        deepseekProvider({
          id: 'deepseek-ready',
          name: 'Ready',
          secretName: 'READY_KEY',
        }),
      ],
      secrets: { DEEPSEEK_API_KEY: SECRET, READY_KEY: 'ready-secret' },
    });
    expect(gateway.getAvailability()).toEqual({
      available: true,
      providerId: 'deepseek-ready',
      providerName: 'Ready',
    });
  });
});

describe('SearchGateway request and response handling', () => {
  it('calls the official endpoint with bearer auth and parses/clamps results safely', async () => {
    const longTitle = 't'.repeat(400);
    const payload = {
      type: 'text',
      results: [
        {
          title: `  ${longTitle}  `,
          url: 'https://example.com/a',
          snippet: '  useful snippet  ',
          summary: 'summary',
          content: 'full page content',
          site_name: 'Example',
          date: '2026-01-01',
          authority: 3,
          rerank_score: 2.5,
        },
        { title: 'bad url', url: 'javascript:alert(1)' },
        { title: '', url: 'https://example.com/b' },
        null,
      ],
    };
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const gateway = new SearchGateway({
      providers: [deepseekProvider()],
      secrets: { DEEPSEEK_API_KEY: SECRET },
      fetchImpl: jsonFetch(200, payload, calls),
    });

    const response = await gateway.search({
      query: '  Lumia search  ',
      count: 999,
      needContent: false,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.deepseek.com/v1/tools/search');
    const init = calls[0]!.init;
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${SECRET}`);
    expect(JSON.parse(String(init.body))).toEqual({
      type: 'text',
      query: 'Lumia search',
      count: 50,
      need_content: false,
    });

    expect(response.query).toBe('Lumia search');
    expect(response.providerId).toBe('deepseek');
    expect(response.providerName).toBe('DeepSeek');
    expect(response.results).toHaveLength(2);
    const first = response.results[0]!;
    expect(first.title).toHaveLength(300);
    expect(first.url).toBe('https://example.com/a');
    expect(first.snippet).toBe('useful snippet');
    expect(first.summary).toBe('summary');
    expect(first.siteName).toBe('Example');
    expect(first.date).toBe('2026-01-01');
    expect(first.authority).toBe(3);
    expect(first.rerankScore).toBe(2.5);
    expect(first.content).toBeUndefined();
    expect(response.results[1]).toEqual({ title: 'https://example.com/b', url: 'https://example.com/b', snippet: '' });

    const withContent = await gateway.search({ query: 'Lumia', count: 0, needContent: true });
    const body = JSON.parse(String(calls[1]?.init.body));
    expect(body.count).toBe(1);
    expect(body.need_content).toBe(true);
    expect(withContent.results[0]?.content).toBe('full page content');
  });

  it('rejects invalid queries before contacting the provider', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const gateway = new SearchGateway({
      providers: [deepseekProvider()],
      secrets: { DEEPSEEK_API_KEY: SECRET },
      fetchImpl: jsonFetch(200, { results: [] }, calls),
    });
    await expect(gateway.search({ query: '   ' })).rejects.toMatchObject({
      code: 'SEARCH_BAD_REQUEST',
      status: 400,
    });
    await expect(gateway.search({ query: 'x'.repeat(10_001) })).rejects.toMatchObject({
      code: 'SEARCH_BAD_REQUEST',
      status: 400,
    });
    expect(calls).toHaveLength(0);
  });

  it('rejects malformed upstream payloads as protocol errors', async () => {
    const gateway = new SearchGateway({
      providers: [deepseekProvider()],
      secrets: { DEEPSEEK_API_KEY: SECRET },
      fetchImpl: jsonFetch(200, { unexpected: true }),
    });
    await expect(gateway.search({ query: 'Lumia' })).rejects.toMatchObject({
      code: 'SEARCH_PROTOCOL_ERROR',
      status: 502,
    });
  });

  it('requires a configured provider when searching', async () => {
    const gateway = new SearchGateway({
      providers: [],
      secrets: {},
    });
    await expect(gateway.search({ query: 'Lumia' })).rejects.toMatchObject({
      code: 'SEARCH_NOT_CONFIGURED',
      status: 400,
    });
  });
});

describe('SearchGateway error mapping and aborts', () => {
  it.each([
    [400, 'SEARCH_BAD_REQUEST', 502, false],
    [401, 'SEARCH_AUTH_FAILED', 502, false],
    [402, 'SEARCH_INSUFFICIENT_BALANCE', 402, false],
    [403, 'SEARCH_AUTH_FAILED', 502, false],
    [408, 'SEARCH_TIMEOUT', 504, true],
    [413, 'SEARCH_QUERY_TOO_LONG', 502, false],
    [429, 'SEARCH_RATE_LIMITED', 429, true],
    [500, 'SEARCH_PROVIDER_ERROR', 502, true],
    [503, 'SEARCH_PROVIDER_ERROR', 502, true],
  ])(
    'maps HTTP %s to %s',
    async (upstreamStatus, code, status, retryable) => {
      const gateway = new SearchGateway({
        providers: [deepseekProvider()],
        secrets: { DEEPSEEK_API_KEY: SECRET },
        fetchImpl: jsonFetch(upstreamStatus, {
          error: `upstream detail ${SECRET}`,
        }),
      });
      let caught: unknown;
      try {
        await gateway.search({ query: 'Lumia' });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AiCoreError);
      expect(caught).toMatchObject({ code, status, retryable });
      expect((caught as Error).message).not.toContain(SECRET);
    },
  );

  it('maps network failures to a retryable unreachable error', async () => {
    const gateway = new SearchGateway({
      providers: [deepseekProvider()],
      secrets: { DEEPSEEK_API_KEY: SECRET },
      fetchImpl: (() => Promise.reject(new TypeError('network down'))) as typeof fetch,
    });
    await expect(gateway.search({ query: 'Lumia' })).rejects.toMatchObject({
      code: 'SEARCH_UNREACHABLE',
      status: 502,
      retryable: true,
    });
  });

  it('throws AiAbortError when the caller signal is already aborted', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const gateway = new SearchGateway({
      providers: [deepseekProvider()],
      secrets: { DEEPSEEK_API_KEY: SECRET },
      fetchImpl: jsonFetch(200, { results: [] }, calls),
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      gateway.search({ query: 'Lumia', signal: controller.signal }),
    ).rejects.toBeInstanceOf(AiAbortError);
    expect(calls).toHaveLength(0);
  });

  it('times out long-running search requests with a retryable 504', async () => {
    const gateway = new SearchGateway({
      providers: [deepseekProvider()],
      secrets: { DEEPSEEK_API_KEY: SECRET },
      defaultTimeoutMs: 1_000,
      fetchImpl: ((_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        })) as typeof fetch,
    });
    await expect(gateway.search({ query: 'Lumia' })).rejects.toMatchObject({
      code: 'SEARCH_TIMEOUT',
      status: 504,
      retryable: true,
    });
  });
});
