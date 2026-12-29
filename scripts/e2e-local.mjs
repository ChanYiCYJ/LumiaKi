#!/usr/bin/env node
/**
 * Lumia Blog LOCAL end-to-end API smoke test.
 *
 * Requirements:
 *   1. Astro dev/preview server at LUMIA_E2E_BASE_URL (default http://127.0.0.1:4321)
 *   2. Local OpenAI-compatible TEST DOUBLE at 127.0.0.1:4010: `node scripts/test-upstream.mjs`
 *   3. `.dev.vars` (or environment) containing ADMIN_BOOTSTRAP_TOKEN and
 *      ALLOW_INSECURE_PROVIDER_URLS=true + CUSTOM_OPENAI_API_KEY.
 *
 * This script talks to the real Worker APIs and D1. The model replies come from
 * the clearly-labelled local test double; this is an integration test, not a
 * claim that a production model provider was used.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const baseUrl = process.env.LUMIA_E2E_BASE_URL ?? 'http://127.0.0.1:4321';
const vars = {};
try {
  for (const line of readFileSync('.dev.vars', 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index > 0) vars[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
  }
} catch {
  // use explicit environment variables
}
const bootstrapToken = process.env.ADMIN_BOOTSTRAP_TOKEN ?? vars.ADMIN_BOOTSTRAP_TOKEN;
assert.ok(bootstrapToken, 'ADMIN_BOOTSTRAP_TOKEN is required in env or .dev.vars');

const runTag = `e2e-${Date.now().toString(36)}`;
const adminEmail = process.env.LUMIA_E2E_EMAIL ?? 'e2e-admin@lumia.test';
const adminPassword = process.env.LUMIA_E2E_PASSWORD ?? 'LumiaLocal!2026';
let cookie = '';
let csrf = '';
const results = [];

function log(message) {
  console.log(`[e2e] ${message}`);
}

function pass(name) {
  results.push(name);
  log(`PASS ${name}`);
}

async function rawApi(path, options = {}) {
  const { method = 'GET', body, headers = {}, csrf: withCsrf = true, redirect = 'manual' } = options;
  const finalHeaders = { ...headers };
  if (cookie) finalHeaders.cookie = cookie;
  if (withCsrf && csrf && method !== 'GET' && method !== 'HEAD') {
    finalHeaders['x-csrf-token'] = csrf;
  }
  let payload = body;
  if (body !== undefined && !(body instanceof FormData) && typeof body !== 'string') {
    finalHeaders['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: finalHeaders,
    ...(payload !== undefined ? { body: payload } : {}),
    redirect,
    signal: options.signal,
  });
}

async function api(path, options = {}) {
  const response = await rawApi(path, options);
  if (response.status === 204) return { response, json: null };
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // leave null
  }
  if (options.expectStatus) {
    const statuses = Array.isArray(options.expectStatus) ? options.expectStatus : [options.expectStatus];
    assert.ok(
      statuses.includes(response.status),
      `${options.method ?? 'GET'} ${path} returned ${response.status}: ${text.slice(0, 500)}`,
    );
  } else if (!response.ok) {
    throw new Error(`${options.method ?? 'GET'} ${path} -> ${response.status}: ${text.slice(0, 500)}`);
  }
  return { response, json, text };
}

function takeCookieFrom(response) {
  const setCookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  for (const header of setCookies) {
    const pair = header.split(';')[0];
    if (pair.startsWith('lumia_session=')) cookie = pair;
  }
}

function parseFrame(frame) {
  let event;
  let id;
  const data = [];
  for (const line of frame.replace(/\r\n/g, '\n').split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon >= 0 ? line.slice(0, colon) : line;
    const value = colon >= 0 ? line.slice(colon + 1).replace(/^ /, '') : '';
    if (field === 'event') event = value;
    else if (field === 'id') id = value;
    else if (field === 'data') data.push(value);
  }
  if (!data.length) return null;
  return { event, id, data: data.join('\n') };
}

async function readSse(response, onEvent, signal) {
  assert.ok(response.body, 'response body is missing');
  assert.ok(response.headers.get('content-type')?.includes('text/event-stream'), 'expected text/event-stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let separator = buffer.indexOf('\n\n');
      while (separator >= 0) {
        const frame = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        separator = buffer.indexOf('\n\n');
        const parsed = parseFrame(frame);
        if (!parsed) continue;
        let data = parsed.data;
        try {
          data = JSON.parse(parsed.data);
        } catch {
          // keep raw text
        }
        await onEvent({ event: parsed.event, id: parsed.id, data });
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

async function chat(body, onEvent) {
  const response = await rawApi('/api/ai/chat', { method: 'POST', body });
  const contentType = response.headers.get('content-type') ?? '';
  if (!response.ok || contentType.includes('application/json')) {
    const text = await response.text();
    throw new Error(`chat failed (${response.status}): ${text.slice(0, 800)}`);
  }
  const events = [];
  await readSse(response, async (event) => {
    events.push(event);
    if (onEvent) await onEvent(event);
  });
  return events;
}

async function callEditorProxy(body) {
  const response = await rawApi('/api/editor/ai/agent', { method: 'POST', body });
  if (!response.ok) {
    throw new Error(`editor proxy failed (${response.status}): ${(await response.text()).slice(0, 600)}`);
  }
  const events = [];
  await readSse(response, (event) => {
    events.push(event);
  });
  return events;
}

async function main() {
  log(`base URL ${baseUrl}; run tag ${runTag}`);

  // Auth: bootstrap the first admin, or login if this local DB already has it.
  const bootstrap = await rawApi('/api/auth/bootstrap', {
    method: 'POST',
    csrf: false,
    body: {
      token: bootstrapToken,
      email: adminEmail,
      name: 'E2E Admin',
      password: adminPassword,
    },
  });
  if (bootstrap.status === 201) {
    pass('bootstrap first admin');
  } else {
    assert.equal(bootstrap.status, 409, `unexpected bootstrap status ${bootstrap.status}: ${await bootstrap.text()}`);
    log('admin already existed; using login');
  }
  const login = await rawApi('/api/auth/login', {
    method: 'POST',
    csrf: false,
    body: { email: adminEmail, password: adminPassword },
  });
  if (login.status !== 200) {
    throw new Error(`login failed: ${login.status} ${(await login.text()).slice(0, 500)}`);
  }
  takeCookieFrom(login);
  const loginJson = await login.json();
  csrf = loginJson.csrfToken;
  assert.ok(cookie.startsWith('lumia_session='), 'session cookie missing');
  assert.ok(csrf, 'csrf token missing');
  const me = await api('/api/auth/me');
  assert.equal(me.json.user.role, 'admin');
  pass('session login + me + CSRF token');

  // Provider + gateway.
  const provider = await api('/api/ai/providers', {
    method: 'POST',
    body: {
      id: 'local-test',
      name: 'Local Test Upstream',
      kind: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:4010/v1',
      secretName: 'CUSTOM_OPENAI_API_KEY',
      enabled: true,
      models: [
        {
          id: 'lumia-test-model',
          label: 'Lumia Test Model',
          contextWindow: 128000,
          maxOutputTokens: 4096,
          defaultTemperature: 0.2,
          capabilities: { streaming: true, tools: true, vision: false },
          enabled: true,
        },
      ],
    },
  });
  assert.equal(provider.json.provider.id, 'local-test');
  assert.equal(provider.json.provider.hasApiKey, true);
  const models = await api('/api/ai/models');
  const testModel = models.json.models.find(
    (model) => model.providerId === 'local-test' && model.modelId === 'lumia-test-model',
  );
  assert.ok(testModel?.available);
  pass('configure OpenAI-compatible provider + list available model without exposing key');

  // Content API + revisions + publish workflow.
  const created = await api('/api/posts', {
    method: 'POST',
    body: {
      title: `E2E 文章 ${runTag}`,
      metadata: { excerpt: 'E2E excerpt', category: 'E2E 分类', tags: ['e2e', 'lumia'] },
    },
  });
  assert.equal(created.json.post.status, 'draft');
  assert.equal(created.json.post.version, 1);
  const postId = created.json.post.id;
  const updated = await api(`/api/posts/${postId}`, {
    method: 'PUT',
    body: {
      title: `E2E 文章 ${runTag}（修订）`,
      litexml: '<doc><h2>E2E 小节</h2><p>第一版正文，含 <b>粗体</b>。</p></doc>',
      metadata: { excerpt: 'E2E excerpt updated', category: 'E2E 分类', tags: ['e2e', 'agent'] },
    },
  });
  assert.equal(updated.json.post.version, 2);
  assert.ok(updated.json.post.taxonomy.tags.some((tag) => tag.name === 'agent'));
  const published = await api(`/api/posts/${postId}/publish`, { method: 'POST' });
  assert.equal(published.json.post.status, 'published');
  assert.ok(published.json.post.publishedAt);
  const draftAgain = await api(`/api/posts/${postId}`, {
    method: 'PUT',
    body: { litexml: '<doc><h2>E2E 小节</h2><p>未发布的修订内容。</p></doc>' },
  });
  assert.equal(draftAgain.json.post.status, 'published');
  assert.equal(draftAgain.json.post.version, 3);
  assert.equal(draftAgain.json.post.hasUnpublishedChanges, true);
  pass('posts API: create → revision → publish → published post keeps draft revision');

  // Agent chat: real tool call via pi runtime, D1 run/message persistence.
  const searchEvents = await chat({
    message: '请搜索我的文章',
    mode: 'fast',
    permission: 'write',
    providerId: 'local-test',
    modelId: 'lumia-test-model',
  });
  assert.ok(searchEvents.some((event) => event.event === 'tool_start' && event.data.payload.toolName === 'search_posts'));
  assert.ok(searchEvents.some((event) => event.event === 'tool_result' && event.data.payload.isError === false));
  const searchComplete = searchEvents.find((event) => event.event === 'agent_complete');
  assert.ok(searchComplete, 'agent_complete missing');
  assert.equal(searchComplete.data.payload.status, 'completed');
  const startEvent = searchEvents.find((event) => event.event === 'agent_start');
  const conversationId = startEvent.data.payload.conversationId;
  assert.ok(conversationId);
  const conversation = await api(`/api/conversations/${conversationId}`);
  assert.ok(conversation.json.messages.some((message) => message.role === 'user'));
  assert.ok(conversation.json.messages.some((message) => message.role === 'assistant'));
  assert.ok(conversation.json.runs.some((run) => run.status === 'completed'));
  pass('AI chat SSE: real registered tool, streamed events, D1 conversation/run persistence');

  // Article generation via agent tool + apply generation.
  const articleEvents = await chat({
    message: '请根据主题生成一篇文章草稿：AI 原生博客的发布安全',
    mode: 'auto',
    permission: 'write',
    providerId: 'local-test',
    modelId: 'lumia-test-model',
  });
  assert.ok(articleEvents.some((event) => event.event === 'tool_start' && event.data.payload.toolName === 'generate_article'));
  const articleComplete = articleEvents.find((event) => event.event === 'agent_complete');
  assert.equal(articleComplete?.data.payload.status, 'completed');
  const generations = await api('/api/generations');
  const generated = generations.json.generations.find((item) => item.kind === 'article' && item.status === 'draft');
  assert.ok(generated, 'article generation draft missing');
  assert.ok(generated.litexml.includes('<h1>'));
  const apply = await api(`/api/generations/${generated.id}/apply`, { method: 'POST' });
  assert.equal(apply.json.targetType, 'post');
  const generatedPost = await api(`/api/posts/${apply.json.targetId}`);
  assert.equal(generatedPost.json.post.status, 'draft');
  assert.match(generatedPost.json.post.title, /AI 原生博客的发布安全/);
  pass('article generation draft via real Agent tool → apply as new draft post');

  // Page generation API (streaming preview + schema validation + draft page).
  const pageResponse = await rawApi('/api/ai/generate/page', {
    method: 'POST',
    body: {
      title: `E2E 页面 ${runTag}`,
      brief: '一个解释 Lumia 结构化页面的测试页面。',
      sections: ['hero', 'richText', 'cta'],
      providerId: 'local-test',
      modelId: 'lumia-test-model',
    },
  });
  assert.equal(pageResponse.status, 200, `generate page failed: ${(await pageResponse.clone().text()).slice(0, 500)}`);
  const pageEvents = [];
  await readSse(pageResponse, (event) => pageEvents.push(event));
  const previewEvent = pageEvents.find(
    (event) => event.event === 'generation_preview' && event.data.payload.streaming === false,
  );
  assert.ok(previewEvent?.data.payload.draftId);
  const generatedPage = await api(`/api/pages/${previewEvent.data.payload.draftId}`);
  assert.equal(generatedPage.json.page.status, 'draft');
  assert.ok(generatedPage.json.page.schema.sections.length > 0);
  assert.equal(pageEvents.at(-1)?.event, 'agent_complete');
  pass('POST /api/ai/generate/page streams schema validation and saves a draft page');

  // High-risk tool approval + one-time consumption.
  const approvalEvents = await chat({
    message: '请把站点名称改为 Lumia Test Site',
    mode: 'auto',
    permission: 'write',
    providerId: 'local-test',
    modelId: 'lumia-test-model',
  });
  const approvalRequired = approvalEvents.find((event) => event.event === 'approval_required');
  assert.ok(approvalRequired?.data.payload.approvalId, 'approval_required event missing');
  assert.ok(approvalEvents.some((event) => event.event === 'agent_complete' && event.data.payload.status === 'awaiting_approval'));
  const approvalId = approvalRequired.data.payload.approvalId;
  const approvalConversationId = approvalEvents.find((event) => event.event === 'agent_start').data.payload.conversationId;
  const pending = await api('/api/approvals?status=pending');
  assert.ok(pending.json.approvals.some((approval) => approval.id === approvalId));
  const decided = await api(`/api/approvals/${approvalId}`, {
    method: 'POST',
    body: { decision: 'approved' },
  });
  assert.equal(decided.json.approval.status, 'approved');
  const continued = await chat({
    message: '我已批准，请继续执行。',
    conversationId: approvalConversationId,
    approvalId,
    mode: 'auto',
    permission: 'write',
    providerId: 'local-test',
    modelId: 'lumia-test-model',
  });
  const continuedComplete = continued.find((event) => event.event === 'agent_complete');
  assert.equal(continuedComplete?.data.payload.status, 'completed');
  const approvalsAfter = await api('/api/approvals?status=approved');
  assert.ok(!approvalsAfter.json.approvals.some((approval) => approval.id === approvalId), 'approval was not consumed');
  pass('high-risk tool blocked for approval → human approve → exact tool executed → approval consumed');

  // Abort a slow generation from another POST while SSE is open.
  const abortController = new AbortController();
  const slowResponse = await rawApi('/api/ai/chat', {
    method: 'POST',
    signal: abortController.signal,
    body: {
      message: '慢速响应测试：请保持流式连接',
      mode: 'fast',
      permission: 'read',
      providerId: 'local-test',
      modelId: 'lumia-test-model',
    },
  });
  assert.equal(slowResponse.status, 200);
  const abortEvents = [];
  let abortRunId;
  let abortConversationId;
  await readSse(
    slowResponse,
    async (event) => {
      abortEvents.push(event);
      if (event.event === 'agent_start') {
        abortRunId = event.data.runId;
        abortConversationId = event.data.payload.conversationId;
        await api('/api/ai/abort', { method: 'POST', body: { runId: abortRunId } });
      }
    },
    abortController.signal,
  );
  assert.ok(abortEvents.some((event) => event.event === 'agent_aborted'), 'agent_aborted event missing');
  assert.ok(abortRunId);
  const abortedConversation = await api(`/api/conversations/${abortConversationId}`);
  assert.ok(abortedConversation.json.runs.some((run) => run.id === abortRunId && run.status === 'aborted'));
  pass('POST /api/ai/abort cancels a running Agent and marks the D1 run aborted');

  // Haklex agent proxy: browser-side document tools get a real model turn.
  const proxyMessages = [
    { role: 'system', content: 'You are the Haklex document agent.' },
    {
      role: 'user',
      content:
        '<current_page><title>E2E</title><doc><p id="e2e-block-1">原始段落。</p></doc></current_page>\n请改写选中的段落。',
    },
  ];
  const proxyTools = [
    {
      name: 'replace_node',
      description: 'Replace an existing block node using XML.',
      parameters: {
        type: 'object',
        properties: { blockId: { type: 'string' }, xml: { type: 'string' } },
        required: ['blockId', 'xml'],
      },
    },
  ];
  const proxyFirst = await callEditorProxy({
    model: 'local-test::lumia-test-model',
    messages: proxyMessages,
    tools: proxyTools,
  });
  const firstToolDeltas = proxyFirst
    .filter((event) => event.data?.choices?.[0]?.delta?.tool_calls)
    .flatMap((event) => event.data.choices[0].delta.tool_calls);
  const firstToolName = firstToolDeltas.map((delta) => delta.function?.name).filter(Boolean).join('');
  const firstArguments = firstToolDeltas.map((delta) => delta.function?.arguments ?? '').join('');
  assert.equal(firstToolName, 'replace_node');
  const firstArgs = JSON.parse(firstArguments);
  assert.equal(firstArgs.blockId, 'e2e-block-1');
  const firstToolId = firstToolDeltas.find((delta) => delta.id)?.id;
  assert.ok(firstToolId);
  const proxyFinal = await callEditorProxy({
    model: 'local-test::lumia-test-model',
    messages: [
      ...proxyMessages,
      {
        role: 'assistant_tool_call',
        toolCalls: [{ id: firstToolId, name: 'replace_node', arguments: firstArguments }],
      },
      {
        role: 'tool_result',
        toolCallId: firstToolId,
        content: 'Staged replacement of block e2e-block-1 for review.',
      },
    ],
    tools: proxyTools,
  });
  const finalText = proxyFinal
    .map((event) => event.data?.choices?.[0]?.delta?.content ?? '')
    .join('');
  assert.match(finalText, /Diff Review/);
  assert.ok(proxyFirst.at(-1)?.data === '[DONE]');
  pass('Haklex AI Agent proxy streams a replace_node tool call and final turn');

  // Server-side structured editor transforms.
  for (const operation of ['rewrite', 'continue', 'summarize', 'expand']) {
    const transformed = await api(`/api/editor/ai/${operation}`, {
      method: 'POST',
      body: {
        litexml: '<doc><p id="e2e-block-1">原始段落。</p></doc>',
        instruction: '保持事实，改写得更清晰。',
        selection: { text: '原始段落。', anchorBlockId: 'e2e-block-1' },
        providerId: 'local-test',
        modelId: 'lumia-test-model',
      },
    });
    assert.equal(transformed.json.operation, operation);
    assert.match(transformed.json.litexml, /<doc>/);
    assert.match(transformed.json.litexml, /本地测试上游/);
  }
  pass('editor AI endpoints rewrite/continue/summarize/expand return validated LiteXML suggestions');

  // Media upload through R2 + public content route.
  const form = new FormData();
  form.append(
    'file',
    new File([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')], `e2e-${runTag}.png`, {
      type: 'image/png',
    }),
  );
  form.append('altText', 'E2E 图片');
  const uploaded = await api('/api/media', { method: 'POST', body: form });
  assert.ok(uploaded.json.media.url.startsWith('/api/media/'));
  const mediaResponse = await fetch(`${baseUrl}${uploaded.json.media.url}`);
  assert.equal(mediaResponse.status, 200);
  assert.equal(mediaResponse.headers.get('content-type'), 'image/png');
  pass('media upload to R2 + content serving');

  // Plugin toggle and declarative tool registration.
  const pluginsBefore = await api('/api/plugins');
  const insights = pluginsBefore.json.plugins.find((plugin) => plugin.id === 'content-insights');
  assert.ok(insights?.toolNames.includes('seo_audit'));
  const currentlyEnabled = insights.enabled;
  await api(`/api/plugins/content-insights/${currentlyEnabled ? 'disable' : 'enable'}`, {
    method: 'POST',
  });
  const toggledPlugins = await api('/api/plugins');
  assert.equal(
    toggledPlugins.json.plugins.find((plugin) => plugin.id === 'content-insights')?.enabled,
    !currentlyEnabled,
  );
  await api(`/api/plugins/content-insights/${currentlyEnabled ? 'enable' : 'disable'}`, {
    method: 'POST',
  });
  pass('plugins list exposes registered tool and enable/disable persists');
  const pluginId = 'e2e-seo-pack';
  const manifest = {
    id: pluginId,
    name: 'E2E SEO Pack',
    version: '1.0.0',
    description: 'E2E declarative plugin referencing a trusted builtin tool.',
    tools: [{ name: `e2e_seo_review_${runTag.replace(/[^a-z0-9]/g, '_')}`, toolRef: 'seo_audit' }],
    permissions: ['content:read'],
    promptLines: 'Use the registered E2E tool only for local test.',
  };
  const registered = await api('/api/plugins/declarative', { method: 'POST', body: { manifest } });
  assert.equal(registered.json.plugin.id, pluginId);
  const pluginsAfter = await api('/api/plugins');
  assert.ok(pluginsAfter.json.plugins.some((plugin) => plugin.id === pluginId));
  pass('declarative plugin registration safely aliases a trusted builtin tool');

  // Pages CRUD + publish.
  const pageCreate = await api('/api/pages', {
    method: 'POST',
    body: {
      title: `E2E 页面 ${runTag}`,
      schema: {
        version: 1,
        title: `E2E 页面 ${runTag}`,
        sections: [
          { type: 'hero', heading: 'E2E 页面' },
          { type: 'richText', title: '正文', litexml: '<doc><p>页面第一版。</p></doc>' },
        ],
      },
    },
  });
  assert.equal(pageCreate.json.page.status, 'draft');
  const pageId = pageCreate.json.page.id;
  const pageUpdated = await api(`/api/pages/${pageId}`, {
    method: 'PUT',
    body: { title: `E2E 页面 ${runTag} 修订` },
  });
  assert.equal(pageUpdated.json.page.version, 2);
  const pagePublished = await api(`/api/pages/${pageId}/publish`, { method: 'POST' });
  assert.equal(pagePublished.json.page.status, 'published');
  pass('pages API: create → revision → publish');

  log(`ALL ${results.length} E2E checks passed`);
  console.log(JSON.stringify({ ok: true, baseUrl, passed: results }, null, 2));
}

main().catch((error) => {
  console.error('[e2e] FAILED', error);
  console.error(`[e2e] passed before failure: ${results.join(', ') || '(none)'}`);
  process.exit(1);
});
