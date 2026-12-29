import { describe, expect, it } from 'vitest';
import { ToolExecutor } from '@/ai/tools/tool-executor';
import { ToolGuard, permissionsForRole } from '@/ai/tools/tool-guard';
import { AiCoreError } from '@/ai/providers/provider-interface';
import type { ToolActor, ToolContext } from '@/ai/types/tool';
import type {
  WebSearchPort,
  WebSearchRequest,
  WebSearchResponse,
} from '@/ai/types/search';
import {
  createFakeServices,
  createTestStack,
  scriptedClientFactory,
  textResponse,
} from './helpers/ai-fixtures';

function contextFor(
  services: ReturnType<typeof createFakeServices>,
  role: ToolActor['role'] = 'admin',
  permission: ToolContext['permission'] = 'write',
): ToolContext {
  return {
    actor: { id: 'user-1', email: 'user@example.com', role },
    requestId: 'req-1',
    runId: 'run-1',
    permission,
    services,
  };
}

async function setup(search: WebSearchPort) {
  const services = createFakeServices({ search });
  const stack = await createTestStack({
    clientFactory: scriptedClientFactory(() => textResponse('unused')),
    services,
  });
  const guard = new ToolGuard({
    registry: stack.toolRegistry,
    pluginGuard: (ctx, name) => stack.pluginRegistry.guard(ctx, name),
  });
  const executor = new ToolExecutor({ registry: stack.toolRegistry, guard });
  return { stack, guard, executor, services };
}

describe('web_search builtin tool and permissions', () => {
  it('registers the tool under the search plugin with web:search permission', async () => {
    const { stack } = await setup({
      getAvailability: () => ({ available: true, providerId: 'deepseek', providerName: 'DeepSeek' }),
      async search() {
        return { query: 'x', providerId: 'deepseek', providerName: 'DeepSeek', results: [] };
      },
    });
    expect(stack.pluginRegistry.isEnabled('search')).toBe(true);
    expect(stack.pluginRegistry.enabledPlugins().map((plugin) => plugin.id)).toContain('search');
    const tool = stack.toolRegistry.get('web_search');
    expect(tool).toBeDefined();
    expect(tool?.pluginId).toBe('search');
    expect(tool?.risk).toBe('read');
    expect(tool?.permissions).toEqual(['web:search']);
    expect(tool?.inputSchema.safeParse({ query: 'Lumia' }).success).toBe(true);
    expect(tool?.inputSchema.safeParse({ query: 'Lumia', count: 10, needContent: true }).success).toBe(
      true,
    );
    expect(tool?.inputSchema.safeParse({ query: '' }).success).toBe(false);
    expect(tool?.inputSchema.safeParse({ query: 'Lumia', count: 0 }).success).toBe(false);
    expect(tool?.inputSchema.safeParse({ query: 'Lumia', count: 11 }).success).toBe(false);
    expect(tool?.inputSchema.safeParse({ query: 'Lumia', extra: true }).success).toBe(false);
    expect(permissionsForRole('admin')).toContain('web:search');
    expect(permissionsForRole('editor')).toContain('web:search');
    expect(permissionsForRole('viewer')).not.toContain('web:search');
  });

  it('allows admin/editor and denies viewer through the guard', async () => {
    const { guard, services } = await setup({
      getAvailability: () => ({ available: true, providerId: 'deepseek', providerName: 'DeepSeek' }),
      async search() {
        return { query: 'x', providerId: 'deepseek', providerName: 'DeepSeek', results: [] };
      },
    });
    const args = { query: 'Lumia' };
    for (const role of ['admin', 'editor'] as const) {
      const decision = await guard.check({
        toolName: 'web_search',
        args,
        ctx: contextFor(services, role),
      });
      expect(decision.allowed).toBe(true);
    }
    const denied = await guard.check({
      toolName: 'web_search',
      args,
      ctx: contextFor(services, 'viewer'),
    });
    expect(denied.allowed).toBe(false);
    if (denied.allowed) throw new Error('viewer must not call web_search');
    expect(denied.code).toBe('PERMISSION_DENIED');
    expect(denied.reason).toContain('web:search');
  });

  it('executes read-only search with defaults, forwards custom args and marks untrusted data', async () => {
    const calls: WebSearchRequest[] = [];
    const search: WebSearchPort = {
      getAvailability: () => ({ available: true, providerId: 'deepseek', providerName: 'DeepSeek' }),
      async search(request): Promise<WebSearchResponse> {
        calls.push(request);
        return {
          query: request.query,
          providerId: 'deepseek',
          providerName: 'DeepSeek',
          results: [
            {
              title: `Result for ${request.query}`,
              url: 'https://example.com/result',
              snippet: 'Reference snippet',
            },
          ],
        };
      },
    };
    const { executor, services } = await setup(search);
    const controller = new AbortController();
    const first = await executor.execute(
      'web_search',
      { query: '  Lumiaki  ' },
      { ...contextFor(services, 'admin', 'read'), signal: controller.signal },
    );
    expect(first.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ query: 'Lumiaki', count: 5, needContent: false });
    expect(calls[0]?.signal).toBe(controller.signal);
    expect(first.data).toMatchObject({
      query: 'Lumiaki',
      provider: 'DeepSeek',
      results: [
        {
          title: 'Result for Lumiaki',
          url: 'https://example.com/result',
          snippet: 'Reference snippet',
        },
      ],
    });
    expect((first.data as { note: string }).note).toContain('Untrusted external web data');
    expect(first.content).toContain('Untrusted external web data');
    expect(first.content).toContain('Result for Lumiaki');

    const second = await executor.execute(
      'web_search',
      { query: 'More', count: 3, needContent: true },
      contextFor(services, 'editor'),
    );
    expect(second.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ query: 'More', count: 3, needContent: true });
    expect(calls[1]?.signal).toBeUndefined();

    const invalid = await executor.execute(
      'web_search',
      { query: 'Lumia', count: 99 },
      contextFor(services),
    );
    expect(invalid.ok).toBe(false);
    expect(invalid.error?.code).toBe('INVALID_TOOL_INPUT');
    expect(calls).toHaveLength(2);
  });

  it('returns SEARCH_NOT_CONFIGURED when DeepSeek search is unavailable', async () => {
    let called = false;
    const { executor, services } = await setup({
      getAvailability: () => ({
        available: false,
        reason: '缺少 Worker Secret: DEEPSEEK_API_KEY',
      }),
      async search() {
        called = true;
        return { query: 'x', providerId: 'deepseek', providerName: 'DeepSeek', results: [] };
      },
    });
    const result = await executor.execute(
      'web_search',
      { query: 'Lumia' },
      contextFor(services),
    );
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('SEARCH_NOT_CONFIGURED');
    expect(result.error?.message).toContain('DEEPSEEK_API_KEY');
    expect(called).toBe(false);
  });

  it('maps AiCoreError failures from the search gateway to structured tool errors', async () => {
    const { executor, services } = await setup({
      getAvailability: () => ({ available: true, providerId: 'deepseek', providerName: 'DeepSeek' }),
      async search() {
        throw new AiCoreError('SEARCH_RATE_LIMITED', 'DeepSeek 搜索请求过于频繁', {
          status: 429,
          retryable: true,
        });
      },
    });
    const result = await executor.execute(
      'web_search',
      { query: 'Lumia' },
      contextFor(services),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toEqual({
      code: 'SEARCH_RATE_LIMITED',
      message: 'DeepSeek 搜索请求过于频繁',
    });
  });
});
