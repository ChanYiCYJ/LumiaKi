import { describe, expect, it } from 'vitest';
import { BudgetTracker, getAgentBudget, AGENT_BUDGETS } from '@/ai/runtime/agent-budget';
import { AgentLifecycle } from '@/ai/runtime/agent-lifecycle';
import { AgentEventEmitter, AgentEventQueue } from '@/ai/runtime/agent-events';
import { buildDeclarativePlugin, parseDeclarativePluginManifest } from '@/ai/plugins/plugin-loader';
import { ModelGateway } from '@/ai/providers/model-gateway';
import { ToolExecutor } from '@/ai/tools/tool-executor';
import { ToolGuard } from '@/ai/tools/tool-guard';
import { siteConfigPatchSchema } from '@/ai/tools/builtin/site';
import type { AgentEvent } from '@/ai/types/events';
import type { PageRecord, ToolContext } from '@/ai/types/tool';
import { hashToolArgs } from '@/ai/tools/tool-guard';
import {
  createFakeServices,
  createTestStack,
  FakeApprovalPort,
  scriptedClientFactory,
  textResponse,
  testGateway,
  toolCallResponse,
} from './helpers/ai-fixtures';

describe('budget policy', () => {
  it('keeps distinct fast/auto/deep budgets in one central table', () => {
    expect(AGENT_BUDGETS.fast.maxToolCalls).toBeLessThan(AGENT_BUDGETS.auto.maxToolCalls);
    expect(AGENT_BUDGETS.auto.maxToolCalls).toBeLessThan(AGENT_BUDGETS.deep.maxToolCalls);
    expect(getAgentBudget('fast')).toBe(AGENT_BUDGETS.fast);
  });

  it('gives auto/deep substantially more loop headroom and reserves a final answer turn', () => {
    expect(AGENT_BUDGETS.auto.maxTurns).toBeGreaterThanOrEqual(20);
    expect(AGENT_BUDGETS.auto.maxToolCalls).toBeGreaterThanOrEqual(50);
    expect(AGENT_BUDGETS.deep.maxTurns).toBeGreaterThan(AGENT_BUDGETS.auto.maxTurns);
    for (const budget of Object.values(AGENT_BUDGETS)) {
      expect(budget.finalizeAtTurn).toBeLessThan(budget.maxTurns);
      expect(budget.finalizeAtToolCalls).toBeLessThan(budget.maxToolCalls);
      expect(budget.maxToolCallsPerTurn).toBeLessThanOrEqual(budget.maxToolCalls);
    }
  });

  it('enters proactive finalization before the hard limit and blocks tools', () => {
    const tracker = new BudgetTracker('fast');
    for (let i = 0; i < tracker.budget.finalizeAtTurn; i += 1) {
      expect(tracker.needsFinalization().needed).toBe(false);
      tracker.recordTurn();
    }
    const decision = tracker.needsFinalization();
    expect(decision.needed).toBe(true);
    expect(decision.reason).toBe('finalize_turn');
    tracker.beginFinalization(decision.reason!);
    expect(tracker.canCallTool().allowed).toBe(false);
    expect(tracker.snapshot().finalizing).toBe(true);
  });

  it('marks exhausted at the hard tool/token ceiling', () => {
    const tracker = new BudgetTracker('fast');
    for (let i = 0; i < tracker.budget.maxToolCalls; i += 1) tracker.recordToolCall();
    expect(tracker.hardLimitReason()).toBe('budget_tool_calls');
    expect(tracker.snapshot().exhausted).toBe(true);
    tracker.addUsage({ inputTokens: 20_000, outputTokens: 15_000, totalTokens: 35_000 });
    expect(tracker.currentUsage.totalTokens).toBe(35_000);
  });
});

describe('lifecycle and events', () => {
  it('enforces the documented lifecycle transition table', () => {
    const lifecycle = new AgentLifecycle();
    lifecycle.start();
    lifecycle.transition('prompt');
    lifecycle.transition('streaming');
    lifecycle.transition('tool_execution');
    lifecycle.transition('prepare_next_turn');
    lifecycle.transition('streaming');
    lifecycle.finish();
    expect(lifecycle.isTerminal).toBe(true);
    expect(() => lifecycle.transition('streaming')).toThrow();
  });

  it('assigns monotonically increasing sequence numbers and orders queued events', async () => {
    const emitter = new AgentEventEmitter('run-1');
    const queue = new AgentEventQueue();
    emitter.subscribe((event) => queue.push(event));
    await emitter.emit({ type: 'agent_start', payload: { mode: 'fast', providerId: 'p', modelId: 'm' } });
    await emitter.emit({ type: 'assistant_delta', payload: { delta: 'hi' } });
    queue.close();
    const events: AgentEvent[] = [];
    for await (const event of queue) events.push(event);
    expect(events.map((event) => event.type)).toEqual(['agent_start', 'assistant_delta']);
    expect(events.map((event) => event.sequence)).toEqual([1, 2]);
  });
});

describe('Model Gateway', () => {
  it('reports unavailable models instead of faking credentials', () => {
    const gateway = testGateway(scriptedClientFactory(() => textResponse('unused')));
    const models = gateway.listModels();
    expect(models).toHaveLength(1);
    expect(models[0]?.available).toBe(true);

    // A new gateway with no secret must not claim availability.
    const gatewayWithoutKey = new ModelGateway({
      providers: [
        {
          ...modelsProvider(),
          secretName: 'MISSING_SECRET',
        },
      ],
      secrets: {},
    });
    const listed = gatewayWithoutKey.listModels();
    expect(listed[0]?.available).toBe(false);
    expect(listed[0]?.unavailableReason).toContain('MISSING_SECRET');
    expect(() => gatewayWithoutKey.resolveModel()).toThrow(/尚未配置|Worker Secret/);
  });
});

function modelsProvider() {
  return {
    id: 'p',
    name: 'Provider',
    kind: 'openai-compatible' as const,
    baseUrl: 'https://provider.invalid/v1',
    secretName: 'TEST_API_KEY',
    enabled: true,
    builtin: false,
    models: [
      {
        id: 'm',
        label: 'Model',
        contextWindow: 8_000,
        maxOutputTokens: 1_000,
        defaultTemperature: 0.2,
        capabilities: { streaming: true, tools: true, vision: false },
        enabled: true,
      },
    ],
  };
}

describe('Agent Runtime (real pi-agent-core loop with a scripted model transport)', () => {
  it('runs a real registered tool, feeds the result back, and emits unified events', async () => {
    const seenToolResults: string[] = [];
    const clientFactory = scriptedClientFactory((request, call) => {
      if (call === 1) {
        expect(request.tools?.some((tool) => tool.name === 'search_posts')).toBe(true);
        return toolCallResponse('search_posts', { query: 'Hello', limit: 5 });
      }
      for (const message of request.messages) {
        if (message.role === 'tool') seenToolResults.push(message.content);
      }
      return textResponse('Found the post "Hello Lumia".');
    });
    const stack = await createTestStack({ clientFactory });
    const events: AgentEvent[] = [];
    const emitter = new AgentEventEmitter('run-tool');
    emitter.subscribe((event) => {
      events.push(event);
    });

    const result = await stack.executor.run({
      runId: 'run-tool',
      userMessage: 'Find my Hello post',
      mode: 'fast',
      permission: 'write',
      actor: { id: 'user-1', email: 'admin@example.com', role: 'admin' },
      requestId: 'req-1',
      history: [],
      events: emitter,
    });

    expect(result.status).toBe('completed');
    expect(result.content).toContain('Found the post');
    expect(result.toolCalls).toBe(1);
    expect(result.turns).toBeGreaterThanOrEqual(2);
    expect(stack.services.content.calls).toContain('searchPosts');
    expect(seenToolResults.join('\n')).toContain('Hello Lumia');
    expect(stack.persistence.toolStarts).toBe(1);
    expect(stack.persistence.toolEnds).toBe(1);
    expect(stack.persistence.finishes.at(-1)?.status).toBe('completed');
    expect(events.map((event) => event.type)).toEqual(
      expect.arrayContaining([
        'agent_start',
        'assistant_delta',
        'assistant_message',
        'tool_start',
        'tool_result',
        'usage_update',
        'agent_complete',
      ]),
    );
    expect(events.at(-1)?.type).toBe('agent_complete');
  });

  it('stops at a high-risk tool, records an approval, and executes only after explicit approval', async () => {
    const approvals = new FakeApprovalPort();
    const clientFactory = scriptedClientFactory((request, call) => {
      if (call === 1 || call === 2) {
        return toolCallResponse('update_site_config', {
          patch: { siteName: 'Approved Site' },
          reason: 'User asked to rename the site',
        });
      }
      expect(request.messages.some((message) => message.role === 'tool')).toBe(true);
      return textResponse('The approved site configuration change was applied.');
    });
    const stack = await createTestStack({ clientFactory, approvals });
    const shared = {
      mode: 'auto' as const,
      permission: 'write' as const,
      actor: { id: 'user-1', email: 'admin@example.com', role: 'admin' as const },
      requestId: 'req-approval',
      history: [],
    };

    const first = await stack.executor.run({
      ...shared,
      runId: 'run-approval-1',
      conversationId: 'conversation-approval',
      userMessage: 'Rename the site to Approved Site',
    });
    expect(first.status).toBe('awaiting_approval');
    expect(first.approvalId).toBe('approval-1');
    expect(approvals.records.size).toBe(1);
    expect(stack.services.siteApplyCalls).toHaveLength(0);

    const approval = approvals.records.get(first.approvalId!)!;
    const expectedHash = await hashToolArgs({
      patch: { siteName: 'Approved Site' },
      reason: 'User asked to rename the site',
    });
    expect(approval.argsHash).toBe(expectedHash);
    expect(approval.status).toBe('pending');

    approvals.approve(first.approvalId!);
    const second = await stack.executor.run({
      ...shared,
      runId: 'run-approval-2',
      conversationId: 'conversation-approval',
      approvalId: first.approvalId,
      userMessage:
        'The human approved the pending exact operation. Retry update_site_config now.',
    });
    expect(second.status).toBe('completed');
    expect(second.approvalId).toBeUndefined();
    expect(stack.services.siteApplyCalls).toHaveLength(1);
    expect(stack.services.siteApplyCalls[0]?.approvalId).toBe('approval-1');
    expect(second.content).toContain('applied');
  });

  it('aborts a running model stream through the abort registry', async () => {
    const clientFactory = scriptedClientFactory((request) => {
      return (async function* () {
        await new Promise<void>((_resolve, reject) => {
          const abort = () => reject(new DOMException('Aborted', 'AbortError'));
          if (request.signal?.aborted) abort();
          else request.signal?.addEventListener('abort', abort, { once: true });
        });
        yield { type: 'done' as const };
      })();
    });
    const stack = await createTestStack({ clientFactory });
    const events: AgentEvent[] = [];
    const emitter = new AgentEventEmitter('run-abort');
    emitter.subscribe((event) => {
      events.push(event);
    });
    const run = stack.executor.run({
      runId: 'run-abort',
      userMessage: 'Wait forever',
      mode: 'fast',
      permission: 'read',
      actor: { id: 'user-1', email: 'admin@example.com', role: 'admin' },
      requestId: 'req-abort',
      history: [],
      events: emitter,
    });
    setTimeout(() => stack.executor.getAbortRegistry().abort('run-abort', 'user_aborted'), 50);
    const result = await run;
    expect(result.status).toBe('aborted');
    expect(result.aborted).toBe(true);
    expect(stack.persistence.finishes.at(-1)?.status).toBe('aborted');
    expect(events.at(-1)?.type).toBe('agent_aborted');
  });
});

describe('Tool guard and plugin registry', () => {
  it('exposes full public site settings to Agent tools without Gitalk secrets', () => {
    const accepted = siteConfigPatchSchema.safeParse({
      homeBio: 'Home bio',
      tagline: 'Tagline',
      footerNote: 'Footer',
      navigation: [{ label: 'Home', href: '/' }],
      focus: [{ label: 'AI', icon: 'brain' }],
      homeHiddenModules: ['profile'],
      homeModuleLayout: [{ id: 'profile', position: 'before' }],
      localeSettings: { en: { siteName: 'English' } },
      gitalk: { enabled: true, repo: 'owner/repo' },
    });
    expect(accepted.success).toBe(true);
    expect(
      siteConfigPatchSchema.safeParse({ gitalk: { clientSecret: 'must-not-enter-agent' } }).success,
    ).toBe(false);
  });

  it('disabling a plugin removes its tools and removing a declarative plugin alias is safe', async () => {
    const { toolRegistry, pluginRegistry } = await createTestStack({
      clientFactory: scriptedClientFactory(() => textResponse('unused')),
    });
    expect(pluginRegistry.enabledPlugins().map((plugin) => plugin.id)).toContain('content-insights');
    expect(toolRegistry.has('seo_audit')).toBe(true);
    await pluginRegistry.setEnabled('content-insights', false);
    expect(pluginRegistry.isEnabled('content-insights')).toBe(false);
    expect(toolRegistry.has('seo_audit')).toBe(false);
    await pluginRegistry.setEnabled('content-insights', true);
    expect(toolRegistry.has('seo_audit')).toBe(true);

    const manifest = parseDeclarativePluginManifest({
      id: 'audit-pack',
      name: 'Audit Pack',
      version: '1.0.0',
      description: 'A declarative alias over the vetted SEO tool.',
      tools: [{ name: 'alias_seo_audit', toolRef: 'seo_audit', label: 'Alias SEO audit' }],
      promptLines: 'Use alias_seo_audit for audits requested through this pack.',
      permissions: ['content:read'],
    });
    const plugin = buildDeclarativePlugin(manifest, (toolRef) => toolRegistry.get(toolRef));
    expect(plugin.tools[0]?.name).toBe('alias_seo_audit');
    expect(plugin.tools[0]?.pluginId).toBe('audit-pack');
    await pluginRegistry.register(plugin, { enabled: true });
    expect(toolRegistry.has('alias_seo_audit')).toBe(true);
    const result = await new ToolExecutor({
      registry: toolRegistry,
      guard: new ToolGuard({ registry: toolRegistry }),
    }).execute('alias_seo_audit', { postId: 'post-1' }, createToolContext());
    expect(result.ok).toBe(true);
    expect(JSON.parse(result.content).metrics.headings).toBe(0);
  });

  it('imports Markdown through the agent tool as a draft', async () => {
    const services = createFakeServices();
    const { toolRegistry, pluginRegistry } = await createTestStack({
      clientFactory: scriptedClientFactory(() => textResponse('unused')),
      services,
    });
    const guard = new ToolGuard({
      registry: toolRegistry,
      pluginGuard: (ctx, name) => pluginRegistry.guard(ctx, name),
    });
    const executor = new ToolExecutor({ registry: toolRegistry, guard });
    const ctx = createToolContext(services, 'write');
    const registered = toolRegistry.get('import_markdown_draft');
    expect(registered?.permissions).toContain('content:write');

    const result = await executor.execute(
      'import_markdown_draft',
      { markdown: '# 标题\n\n正文 **加粗**', title: '导入测试' },
      ctx,
    );
    expect(result.ok).toBe(true);
    expect(result.content).toContain('导入测试');
    expect(result.content).toContain('draft');
    expect(services.content.calls).toContain('createPostDraft');
    expect(services.content.posts.size).toBe(2);
  });

  it('enforces read-only runs and plugin permissions even when called directly', async () => {
    const services = createFakeServices();
    const { toolRegistry, pluginRegistry } = await createTestStack({
      clientFactory: scriptedClientFactory(() => textResponse('unused')),
      services,
    });
    const guard = new ToolGuard({
      registry: toolRegistry,
      pluginGuard: (ctx, name) => pluginRegistry.guard(ctx, name),
    });
    const executor = new ToolExecutor({ registry: toolRegistry, guard });
    const ctx = createToolContext(services, 'read');
    const denied = await executor.execute('create_post', { title: 'x', litexml: '<doc><p>x</p></doc>' }, ctx);
    expect(denied.ok).toBe(false);
    expect(denied.error?.code).toBe('READ_ONLY_RUN');
    // A viewer cannot call the content write tool even in a write-permitted run.
    const viewer: ToolContext = {
      ...ctx,
      permission: 'write',
      actor: { id: 'viewer', email: 'v@example.com', role: 'viewer' },
    };
    const noPermission = await executor.execute('search_posts', {}, viewer);
    expect(noPermission.ok).toBe(true); // viewer has read permission
    const editor = await executor.execute('get_site_config', {}, { ...viewer, actor: { id: 'e', email: 'e@example.com', role: 'editor' } });
    expect(editor.ok).toBe(true);
    expect((await executor.execute('update_site_config', { patch: { siteName: 'x' } }, viewer)).ok).toBe(false);
  });

  it('registers unified workspace tools and gates publish/delete behind human approval', async () => {
    const approvals = new FakeApprovalPort();
    const stack = await createTestStack({
      clientFactory: scriptedClientFactory(() => textResponse('unused')),
      approvals,
    });
    expect(stack.toolRegistry.get('publish_post')?.risk).toBe('high_risk');
    expect(stack.toolRegistry.get('delete_post')?.risk).toBe('high_risk');
    expect(stack.toolRegistry.get('publish_page')?.risk).toBe('high_risk');
    expect(stack.toolRegistry.has('list_taxonomy')).toBe(true);
    expect(stack.toolRegistry.has('create_category')).toBe(true);
    expect(stack.toolRegistry.has('create_tag')).toBe(true);
    expect(stack.toolRegistry.has('get_blog_overview')).toBe(true);
    expect(stack.toolRegistry.get('import_markdown_draft')?.risk).toBe('draft_write');
    expect(
      stack.toolRegistry
        .get('generate_page')
        ?.inputSchema.safeParse({
          title: 'Lists',
          brief: 'Books, friends and cards',
          sections: ['hero', 'bookList', 'friendLinks', 'cardList'],
        }).success,
    ).toBe(true);

    const guard = new ToolGuard({
      registry: stack.toolRegistry,
      approvals,
      pluginGuard: (ctx, name) => stack.pluginRegistry.guard(ctx, name),
    });
    const executor = new ToolExecutor({ registry: stack.toolRegistry, guard });
    const base = {
      ...createToolContext(stack.services),
      runId: 'run-publish',
      conversationId: 'conv-workspace',
      toolCallId: 'call-publish',
    };

    const blocked = await guard.check({
      toolName: 'publish_post',
      args: { postId: 'post-1' },
      ctx: base,
      requestApproval: true,
    });
    expect(blocked.allowed).toBe(false);
    if (blocked.allowed) throw new Error('publish should require approval');
    expect(blocked.code).toBe('APPROVAL_REQUIRED');
    expect(blocked.approvalId).toBeTruthy();
    expect(stack.services.content.posts.get('post-1')?.status).toBe('draft');

    approvals.approve(blocked.approvalId!);
    const published = await executor.execute(
      'publish_post',
      { postId: 'post-1' },
      { ...base, approvalId: blocked.approvalId },
    );
    expect(published.ok).toBe(true);
    expect(published.published).toBe(true);
    expect(stack.services.content.posts.get('post-1')?.status).toBe('published');

    const readOnly = await executor.execute(
      'publish_post',
      { postId: 'post-1' },
      { ...base, runId: 'run-readonly', toolCallId: 'call-readonly', permission: 'read' },
    );
    expect(readOnly.ok).toBe(false);
    expect(readOnly.error?.code).toBe('READ_ONLY_RUN');

    const deleteCtx = { ...base, runId: 'run-delete', toolCallId: 'call-delete' };
    const deleteBlocked = await guard.check({
      toolName: 'delete_post',
      args: { postId: 'post-1' },
      ctx: deleteCtx,
      requestApproval: true,
    });
    expect(deleteBlocked.allowed).toBe(false);
    if (deleteBlocked.allowed) throw new Error('delete should require approval');
    approvals.approve(deleteBlocked.approvalId!);
    const deleted = await executor.execute(
      'delete_post',
      { postId: 'post-1' },
      { ...deleteCtx, approvalId: deleteBlocked.approvalId },
    );
    expect(deleted.ok).toBe(true);
    expect(deleted.deleted).toBe(true);
    expect(stack.services.content.posts.has('post-1')).toBe(false);
  });

  it('registers Skill-parity tools and enforces Studio current-page scope', async () => {
    const approvals = new FakeApprovalPort();
    const services = createFakeServices();
    let page: PageRecord = {
      id: 'page-1',
      title: 'Initial page',
      slug: 'initial',
      status: 'draft',
      schema: { version: 1, title: 'Initial page', sections: [] },
      version: 1,
      updatedAt: new Date().toISOString(),
    };
    services.pages.getPage = async (id) => (id === 'page-1' ? page : null);
    services.pages.savePageDraft = async (input) => {
      page = {
        ...page,
        title: input.title,
        schema: input.schema,
        version: page.version + 1,
        updatedAt: new Date().toISOString(),
      };
      return page;
    };
    services.pages.setPageSlug = async (id, slug) => {
      if (id !== page.id) return null;
      page = { ...page, slug };
      return page;
    };
    services.pages.publishPage = async (id) => {
      if (id !== page.id) return null;
      page = { ...page, status: 'published' };
      return page;
    };

    const stack = await createTestStack({
      clientFactory: scriptedClientFactory(() => textResponse('unused')),
      services,
      approvals,
    });
    for (const name of [
      'list_pages',
      'get_page',
      'create_page',
      'delete_page',
      'update_category',
      'delete_tag',
      'update_media_metadata',
      'delete_media',
      'enable_plugin',
      'register_declarative_plugin',
      'list_providers',
      'save_provider',
      'toggle_provider',
      'batch_posts',
      'get_current_page',
      'update_current_page',
      'publish_current_page',
    ]) {
      expect(stack.toolRegistry.has(name)).toBe(true);
    }

    const scoped = stack.toolRegistry.filter([
      'get_current_page',
      'update_current_page',
      'publish_current_page',
    ]);
    expect(scoped.names().sort()).toEqual([
      'get_current_page',
      'publish_current_page',
      'update_current_page',
    ]);
    expect(scoped.has('update_site_config')).toBe(false);
    expect(scoped.has('delete_post')).toBe(false);

    const guard = new ToolGuard({
      registry: stack.toolRegistry,
      approvals,
      pluginGuard: (ctx, name) => stack.pluginRegistry.guard(ctx, name),
    });
    const executor = new ToolExecutor({ registry: stack.toolRegistry, guard });
    const scopedContext = {
      ...createToolContext(services),
      scopePageId: 'page-1',
      runId: 'run-studio',
      conversationId: 'conv-studio',
      toolCallId: 'call-studio',
    };

    const read = await executor.execute('get_current_page', {}, scopedContext);
    expect(read.ok).toBe(true);
    expect((read.data as PageRecord).id).toBe('page-1');

    const unscoped = await executor.execute('get_current_page', {}, createToolContext(services));
    expect(unscoped.ok).toBe(false);
    expect(unscoped.error?.code).toBe('SCOPE_REQUIRED');

    const updated = await executor.execute(
      'update_current_page',
      { title: 'Renamed current page' },
      scopedContext,
    );
    expect(updated.ok).toBe(true);
    expect(page.title).toBe('Renamed current page');
    expect(page.version).toBe(2);

    const blocked = await guard.check({
      toolName: 'publish_current_page',
      args: {},
      ctx: scopedContext,
      requestApproval: true,
    });
    expect(blocked.allowed).toBe(false);
    if (blocked.allowed) throw new Error('publish_current_page must require approval');
    expect(blocked.code).toBe('APPROVAL_REQUIRED');
    expect(blocked.approvalId).toBeTruthy();
    expect(page.status).toBe('draft');

    approvals.approve(blocked.approvalId!);
    const published = await executor.execute(
      'publish_current_page',
      {},
      { ...scopedContext, approvalId: blocked.approvalId },
    );
    expect(published.ok).toBe(true);
    expect(page.status).toBe('published');
  });
});

function createToolContext(
  services = createFakeServices(),
  permission: 'read' | 'write' = 'write',
): ToolContext {
  return {
    actor: { id: 'admin-1', email: 'admin@example.com', role: 'admin' },
    requestId: 'req-direct',
    runId: 'run-direct',
    permission,
    services,
  };
}
