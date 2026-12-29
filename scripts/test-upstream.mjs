#!/usr/bin/env node
/**
 * LOCAL TEST DOUBLE — NOT A REAL MODEL.
 *
 * Deterministic OpenAI-compatible upstream for end-to-end verification of
 * Lumia's Model Gateway, pi Agent Runtime, provider proxy and diffs. It emits
 * recognizable "本地测试上游" text so no one can mistake it for a production model.
 *
 * Usage:
 *   node scripts/test-upstream.mjs            # listens on 127.0.0.1:4010
 *   MOCK_LLM_PORT=4010 node scripts/test-upstream.mjs
 *
 * Point an OpenAI-compatible Provider at http://127.0.0.1:4010/v1 in local dev.
 */
import http from 'node:http';

const port = Number(process.env.MOCK_LLM_PORT ?? 4010);
let toolCounter = 0;
let rewriteCounter = 0;

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object' && 'text' in part) return String(part.text ?? '');
      return '';
    })
    .join('');
}

function xmlEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function toolNamesOf(tools) {
  if (!Array.isArray(tools)) return [];
  return tools.map((tool) => tool?.function?.name ?? tool?.name).filter(Boolean);
}

function lastUserIndex(messages) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') return i;
  }
  return -1;
}

function lastToolResult(messages, afterIndex) {
  let result = '';
  for (let i = afterIndex + 1; i < messages.length; i += 1) {
    if (messages[i]?.role === 'tool') result = textOf(messages[i].content);
  }
  return result;
}

function parseApprovedTool(text) {
  const marker = 'A human explicitly approved a pending high-risk tool call. Tool: ';
  const start = text.indexOf(marker);
  if (start < 0) return null;
  const rest = text.slice(start + marker.length);
  const split = rest.indexOf('. Exact arguments: ');
  if (split < 0) return null;
  const tool = rest.slice(0, split).trim();
  const tail = rest.slice(split + '. Exact arguments: '.length);
  const endMarker = '. Retry that exact tool call';
  const end = tail.indexOf(endMarker);
  if (end < 0) return null;
  try {
    return { tool, args: JSON.parse(tail.slice(0, end)) };
  } catch {
    return null;
  }
}

function mockArticle(topic) {
  const title = xmlEscape(topic || 'Lumia 本地测试文章');
  return [
    '<doc>',
    `<h1>${title}：一次可复核的 AI 写作实验</h1>`,
    '<p>这是一篇由本地测试上游生成的结构化草稿，用于验证 Lumia 的 LiteXML → Lexical → Markdown 管线。它不代表任何真实模型的输出。</p>',
    '<h2>为什么要先形成草稿</h2>',
    '<p>编辑器和 Agent 都应该先产出可审核的草稿，而不是直接发布。<b>人工接受</b>才是内容进入正式版本的门槛。</p>',
    '<h2>我们如何验证</h2>',
    '<ul><li><p>在 Haklex 编辑器中打开草稿并保持结构化格式。</p></li><li><p>在 Diff Review 中接受或拒绝 AI 修改。</p></li><li><p>接受后生成新的版本，拒绝则原文保持不变。</p></li></ul>',
    '<h2>结论</h2>',
    '<p>这是本地测试上游的验证文本。请在正式使用前配置真实的模型 Provider 与密钥。</p>',
    '</doc>',
  ].join('\n');
}

function mockPage(title, userText) {
  const allowedLine = userText.match(/Use only these section types:\s*(.+?)\./i)?.[1] ?? '';
  const allowed = allowedLine
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const use = (type) => allowed.length === 0 || allowed.includes(type);
  const sections = [];
  const sectionsRequested = ['hero', 'richText', 'featureGrid', 'cta'].filter(use);
  if (sectionsRequested.length === 0) sectionsRequested.push('richText');
  for (const type of sectionsRequested) {
    if (type === 'hero') {
      sections.push({
        type: 'hero',
        heading: title,
        subheading: '本地测试上游生成的 Schema 页面草稿，用于验证生成式 UI 管线。',
        primaryCta: { label: '查看文章', href: '/articles' },
      });
    } else if (type === 'richText') {
      sections.push({
        type: 'richText',
        title: '关于这个页面',
        litexml:
          '<doc><p>这是一个本地测试上游生成的结构化页面内容，用来验证 Haklex LiteXML 与页面 Schema 的校验。</p><p>它不是真实模型输出，也不应作为生产内容。</p></doc>',
      });
    } else if (type === 'featureGrid') {
      sections.push({
        type: 'featureGrid',
        title: '工作方式',
        features: [
          { title: '服务端生成', description: '模型调用只发生在 Worker 服务端，密钥不会发送到浏览器。' },
          { title: 'Schema 校验', description: '生成结果在持久化前会经过 Zod 校验。' },
          { title: '人工发布', description: '生成的页面始终先成为草稿。' },
        ],
      });
    } else {
      sections.push({
        type: 'cta',
        heading: '继续探索 Lumiaki',
        buttonLabel: '返回文章',
        buttonHref: '/articles',
      });
    }
  }
  return {
    version: 1,
    title,
    description: '由本地测试上游生成的页面 Schema。',
    sections,
  };
}

function noToolsResponse(systemText, lastUserText) {
  // Localization requests return a valid translation-shaped body so the
  // translation job pipeline can be exercised end to end. This test double
  // deliberately uses recognizable test text, never a real model's output.
  if (
    systemText.includes('bilingual editor and localization specialist') &&
    lastUserText.includes('Source LiteXML:')
  ) {
    const target =
      /Target language: .*?\(([^)]+)\)/.exec(lastUserText)?.[1]?.trim() ?? 'target';
    const sourceTitle = /Source title:\s*(.+)/.exec(lastUserText)?.[1]?.trim() || '本地测试文章';
    const title = `[本地测试译文 ${target}] ${sourceTitle}`.slice(0, 200);
    return JSON.stringify({
      title,
      excerpt: `本地测试译文摘要（${target}）。这不是真实模型输出。`,
      coverAlt: `本地测试封面说明（${target}）`,
      litexml: `<doc><h1>${xmlEscape(title)}</h1><p>这是本地测试上游为翻译任务生成的目标语言草稿，用于验证首次翻译、重新翻译与回退链路。</p></doc>`,
    });
  }
  if (systemText.includes('senior editor for Lumiaki') || lastUserText.includes('Return the complete LiteXML document now')) {
    const topic = /Topic:\s*(.+)/i.exec(lastUserText)?.[1]?.trim() ?? 'Lumia 本地测试文章';
    return mockArticle(topic.slice(0, 120));
  }
  if (systemText.includes('schema-driven pages for Lumiaki') || /Page title:/i.test(lastUserText)) {
    const title = /Page title:\s*(.+)/i.exec(lastUserText)?.[1]?.trim() || 'Lumia 测试页面';
    return JSON.stringify(mockPage(title.slice(0, 80), lastUserText));
  }
  if (systemText.includes('structured rich-text editing engine') || lastUserText.includes('<operation>')) {
    const operation = /<operation>([^<]+)<\/operation>/i.exec(lastUserText)?.[1]?.trim() ?? 'rewrite';
    if (operation === 'continue') {
      return '<doc><p>这是本地测试上游继续生成的新段落，用于验证流式编辑的插入操作。</p></doc>';
    }
    return '<doc><p>这是由本地测试上游返回的改写结果，用于验证结构化编辑与 Diff Review 审核流程。</p></doc>';
  }
  return '这是 Lumia 本地测试上游的回复。当前请求没有配置对应的测试动作。';
}

function chooseAction(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const tools = Array.isArray(body.tools) ? body.tools : [];
  const names = toolNamesOf(tools);
  const lastIndex = lastUserIndex(messages);
  const lastUserText = lastIndex >= 0 ? textOf(messages[lastIndex].content) : '';
  const systemText = messages
    .filter((message) => message.role === 'system')
    .map((message) => textOf(message.content))
    .join('\n');
  const slow = /(慢速|slow[_ -]?stream|slow response)/i.test(lastUserText);
  const toolResult = lastToolResult(messages, lastIndex);

  if (toolResult) {
    return {
      type: 'text',
      text:
        names.includes('replace_node') || names.includes('insert_node')
          ? '改写建议已暂存，请在 Diff Review 面板中审阅。接受后会保存新版本，拒绝不会修改原文。'
          : `工具已经执行完成。结果摘要：${toolResult.slice(0, 280)}`,
      slow,
    };
  }

  if (names.length === 0) {
    return { type: 'text', text: noToolsResponse(systemText, lastUserText), slow };
  }

  const approved = parseApprovedTool(lastUserText);
  if (approved && names.includes(approved.tool)) {
    return { type: 'tool', name: approved.tool, args: approved.args };
  }

  const makeCall = (name, args) => ({ type: 'tool', name, args });
  const has = (name) => names.includes(name);

  // Studio Pilot current-page actions (local verification only).
  if (has('get_current_page') && /读取当前页面|current page/i.test(lastUserText)) {
    return makeCall('get_current_page', {});
  }
  if (
    has('update_current_page') &&
    /(当前页面|current page)/i.test(lastUserText) &&
    /(标题|title)/i.test(lastUserText)
  ) {
    const title =
      /(?:改为|修改为|改成|title\s*[:：]?)\s*[“"']?([^"”'\n]+)/i.exec(lastUserText)?.[1]?.trim() ||
      'Pilot 更新的页面标题';
    return makeCall('update_current_page', { title });
  }
  if (has('publish_current_page') && /发布当前页面|publish current page/i.test(lastUserText)) {
    return makeCall('publish_current_page', {});
  }

  if (has('generate_article') && /(生成|写一篇|generate|draft).*(文章|article)|文章.*(生成|草稿)/i.test(lastUserText)) {
    const topic = lastUserText.replace(/^.*?(关于|主题[:：]?|topic[:：]?)/i, '').trim() || lastUserText;
    return makeCall('generate_article', {
      topic: topic.slice(0, 120),
      instructions: '只用于 Lumia 本地端到端验证。',
      targetWords: 700,
    });
  }

  if (has('generate_page') && /(生成|generate).*(页面|page)|(页面|page).*(生成|草稿)/i.test(lastUserText)) {
    return makeCall('generate_page', {
      title: 'Lumia 本地测试页面',
      brief: lastUserText.slice(0, 300),
    });
  }

  if (has('update_site_config') && /(站点|site).*(名称|配置)|(改名|重命名)|update_site_config/i.test(lastUserText)) {
    return makeCall('update_site_config', {
      patch: { siteName: 'Lumia Test Site' },
      reason: 'Lumia 本地端到端验证：更新站点名称',
    });
  }

  if (has('replace_node')) {
    const match =
      /<(?:p|h[1-6]|blockquote|li|pre|codeblock|img|table)[^>]*\bid="([^"]+)"/i.exec(lastUserText) ??
      /\bid="([^"]+)"/i.exec(lastUserText);
    if (match) {
      rewriteCounter += 1;
      return makeCall('replace_node', {
        blockId: match[1],
        xml: `<p>这是本地测试上游返回的第 ${rewriteCounter} 次改写段落，用于验证 Lumia 与 Haklex 的 Diff Review 流程。</p>`,
      });
    }
    return { type: 'text', text: '我没有在上下文中找到需要改写的块 ID，因此没有生成 diff。' };
  }

  if (has('list_plugins') && /(插件|plugin)/i.test(lastUserText)) {
    return makeCall('list_plugins', {});
  }

  if (has('search_posts') && /(搜索|查找|列出|列表|最近|文章|post|search)/i.test(lastUserText)) {
    return makeCall('search_posts', { limit: 5 });
  }

  return {
    type: 'text',
    text: '本地测试上游没有为这条消息配置工具动作。你可以尝试"搜索文章"、"生成文章草稿"或"更新站点名称"来验证不同路径。',
    slow,
  };
}

function usageFor(messages, outputText) {
  const inputChars = messages.reduce((sum, message) => sum + textOf(message.content).length, 0);
  const outputChars = outputText.length;
  const input = Math.max(1, Math.ceil(inputChars / 4));
  const output = Math.max(1, Math.ceil(outputChars / 4));
  return { prompt_tokens: input, completion_tokens: output, total_tokens: input + output };
}

function sendChunk(res, model, delta, finishReason = null) {
  if (res.writableEnded || res.destroyed) return false;
  res.write(
    `data: ${JSON.stringify({
      id: 'chatcmpl-mock',
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1_000),
      model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    })}\n\n`,
  );
  return true;
}

function sendUsage(res, model, usage) {
  if (res.writableEnded || res.destroyed) return;
  res.write(
    `data: ${JSON.stringify({
      id: 'chatcmpl-mock',
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1_000),
      model,
      choices: [],
      usage,
    })}\n\n`,
  );
}

function finish(res, model, usage) {
  if (res.writableEnded || res.destroyed) return;
  sendUsage(res, model, usage);
  res.write('data: [DONE]\n\n');
  res.end();
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function respond(_req, res, body) {
  const model = body.model || 'lumia-test-model';
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const action = chooseAction(body);

  if (body.stream !== true) {
    const usage = usageFor(messages, action.type === 'tool' ? JSON.stringify(action.args) : action.text);
    const message =
      action.type === 'tool'
        ? {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: `call_mock_${++toolCounter}`,
                type: 'function',
                function: { name: action.name, arguments: JSON.stringify(action.args) },
              },
            ],
          }
        : { role: 'assistant', content: action.text };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'chatcmpl-mock',
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1_000),
        model,
        choices: [{ index: 0, message, finish_reason: action.type === 'tool' ? 'tool_calls' : 'stop' }],
        usage,
      }),
    );
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  res.write(': mock upstream stream\n\n');
  sendChunk(res, model, { role: 'assistant', content: '' });

  if (action.type === 'tool') {
    const id = `call_mock_${++toolCounter}`;
    const args = JSON.stringify(action.args);
    const half = Math.max(1, Math.floor(args.length / 2));
    sendChunk(res, model, {
      tool_calls: [
        {
          index: 0,
          id,
          type: 'function',
          function: { name: action.name, arguments: args.slice(0, half) },
        },
      ],
    });
    await delay(20);
    sendChunk(res, model, {
      tool_calls: [{ index: 0, function: { arguments: args.slice(half) } }],
    });
    sendChunk(res, model, {}, 'tool_calls');
    finish(res, model, usageFor(messages, args));
    return;
  }

  const text = action.text;
  const chunkSize = action.slow ? 28 : 180;
  const chunks = [];
  for (let i = 0; i < text.length; i += chunkSize) chunks.push(text.slice(i, i + chunkSize));
  if (chunks.length === 0) chunks.push('');
  for (const chunk of chunks) {
    if (action.slow) await delay(450);
    const active = sendChunk(res, model, { content: chunk });
    if (!active) return;
  }
  sendChunk(res, model, {}, 'stop');
  finish(res, model, usageFor(messages, text));
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/health' || req.url === '/v1/health')) {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('lumia local test upstream ok');
    return;
  }
  if (req.method !== 'POST' || !req.url?.startsWith('/v1/chat/completions')) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Not found. This is a local test double.' } }));
    return;
  }
  let raw = '';
  req.setEncoding('utf8');
  req.on('data', (chunk) => {
    raw += chunk;
    if (raw.length > 5_000_000) req.destroy();
  });
  req.on('end', () => {
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Invalid JSON body' } }));
      return;
    }
    respond(req, res, body).catch((error) => {
      console.error('[test-upstream] error', error);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
      if (!res.writableEnded) res.end(JSON.stringify({ error: { message: 'Test upstream failed' } }));
    });
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[test-upstream] local OpenAI-compatible TEST DOUBLE listening on http://127.0.0.1:${port}/v1`);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
