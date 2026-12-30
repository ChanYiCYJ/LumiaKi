#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const USER_AGENT = 'LumiakiMigrator/1.0 (+https://blog.yogofor.top)';
const POST_SLUGS = new Map([
  [1, 'hello-world'],
  [2, 'pomodoro-technique'],
  [3, 'jieyang-happy-run'],
  [4, 'step-by-step-steve-jobs-minimalism'],
  [7, 'alma-and-kimo'],
  [8, 'test'],
]);
const MIME_EXTENSIONS = new Map([
  ['image/svg+xml', 'svg'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/avif', 'avif'],
]);

const HELP = `Usage: node scripts/migrate-yogofor.mjs [options]

Crawls https://yogofor.top and imports every article, its referenced local
images, the source favicon SVG, and the About page into a Lumiaki deployment.
Article createdAt values and asset MIME types are preserved verbatim.

Options:
  --target <url>       Lumiaki origin, e.g. https://blog.yogofor.top
  --source <url>       Source origin (default: https://yogofor.top)
  --db-config <file>   Wrangler config used to align D1 timestamps after publish
  --cache-dir <dir>    Crawl cache directory (default: .tmp/yogofor-migration)
  --dry-run            Crawl and print the plan without writing to the target
  --help               Show this help

Environment for non-dry runs:
  TARGET_ADMIN_EMAIL, TARGET_ADMIN_PASSWORD
`;

function parseArgs(argv) {
  const options = {
    target: process.env.TARGET_BASE_URL || '',
    source: 'https://yogofor.top',
    dbConfig: '',
    cacheDir: '.tmp/yogofor-migration',
    dryRun: false,
    help: false,
  };
  const valueOptions = new Set(['--target', '--source', '--db-config', '--cache-dir']);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }
    if (valueOptions.has(arg)) {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`);
      index += 1;
      if (arg === '--target') options.target = value;
      if (arg === '--source') options.source = value;
      if (arg === '--db-config') options.dbConfig = value;
      if (arg === '--cache-dir') options.cacheDir = value;
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

function trimBaseUrl(value, label) {
  const raw = String(value || '').trim();
  if (!raw) throw new Error(`${label} is required`);
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${label} must be an http(s) URL`);
  }
  return url.toString().replace(/\/+$/, '');
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function sourceJson(sourceBase, path) {
  const url = `${sourceBase}/api/v1${path}`;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': USER_AGENT },
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`GET ${url} -> ${res.status} ${text.slice(0, 200)}`);
      const json = JSON.parse(text);
      if (json && typeof json === 'object' && 'code' in json && json.code !== 0) {
        throw new Error(`GET ${url} -> API code ${json.code}: ${json.message || text.slice(0, 200)}`);
      }
      return json.data;
    } catch (error) {
      lastError = error;
      if (attempt < 2) await sleep(500 * (attempt + 1));
    }
  }
  throw lastError;
}

function normalizeAssetPath(value, sourceOrigin) {
  const raw = String(value ?? '').trim();
  if (!raw || raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('//')) return null;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (url.origin !== sourceOrigin) return null;
      return url.pathname;
    } catch {
      return null;
    }
  }
  if (!raw.startsWith('/')) return null;
  return raw.split(/[?#]/, 1)[0] || null;
}

function cleanAlt(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function collectImageRefsFromHtml(html, add) {
  if (!html) return;
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  for (const image of document.querySelectorAll('img')) {
    add(image.getAttribute('src') || '', image.getAttribute('alt') || '');
  }
}

function collectMarkdownImageRefs(markdown, add) {
  if (!markdown) return;
  for (const match of markdown.matchAll(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    add(match[2] || '', match[1] || '');
  }
}

function collectAssetRefs(articles, about, settings, sourceOrigin) {
  const refs = new Map();
  const add = (rawValue, alt = '') => {
    const assetPath = normalizeAssetPath(rawValue, sourceOrigin);
    if (!assetPath) return;
    const previous = refs.get(assetPath);
    const nextAlt = cleanAlt(alt);
    if (previous) {
      if (!previous.alt && nextAlt) previous.alt = nextAlt;
      return;
    }
    refs.set(assetPath, { sourcePath: assetPath, alt: nextAlt });
  };

  add('/favicon.svg', 'Site favicon');
  for (const article of articles) {
    if (article.cover_image) add(article.cover_image, `${article.title} 封面`);
    collectMarkdownImageRefs(article.content, add);
    collectImageRefsFromHtml(article.content_html, add);
  }
  collectImageRefsFromHtml(about?.content, add);
  for (const value of Object.values(settings || {})) {
    if (typeof value === 'string' && /^\/(?!\/)/.test(value.trim())) add(value, '');
  }
  return refs;
}

async function crawlSource(sourceBase) {
  const sourceOrigin = new URL(sourceBase).origin;
  const settings = await sourceJson(sourceBase, '/settings');
  const categories = await sourceJson(sourceBase, '/categories');
  const tags = await sourceJson(sourceBase, '/tags');
  const about = await sourceJson(sourceBase, '/pages/by-name/About');

  const firstPage = await sourceJson(sourceBase, '/articles?page=1');
  const totalPages = Number(firstPage.total_page ?? firstPage.total_pages ?? firstPage.pages ?? 1);
  const expectedTotal = Number(firstPage.total ?? 0);
  const listItems = Array.isArray(firstPage.items) ? [...firstPage.items] : [];
  for (let page = 2; page <= totalPages; page += 1) {
    await sleep(120);
    const nextPage = await sourceJson(sourceBase, `/articles?page=${page}`);
    if (Array.isArray(nextPage.items)) listItems.push(...nextPage.items);
  }
  const uniqueList = [...new Map(listItems.map((item) => [item.id, item])).values()].sort(
    (left, right) => Number(left.id) - Number(right.id),
  );
  if (uniqueList.length !== expectedTotal) {
    throw new Error(
      `Incomplete article crawl: API reports total=${expectedTotal}, collected=${uniqueList.length}`,
    );
  }

  const articles = [];
  for (const item of uniqueList) {
    await sleep(120);
    const detail = await sourceJson(sourceBase, `/articles/${item.id}`);
    if (!detail || Number(detail.id) !== Number(item.id)) {
      throw new Error(`Article detail mismatch for id=${item.id}`);
    }
    if (!detail.created) throw new Error(`Article ${item.id} has no created timestamp`);
    articles.push(detail);
  }

  const assetRefs = collectAssetRefs(articles, about, settings, sourceOrigin);
  return {
    sourceOrigin,
    settings,
    categories: Array.isArray(categories) ? categories : [],
    tags: Array.isArray(tags) ? tags : [],
    about,
    articles,
    assetRefs,
  };
}

function sniffImageMime(bytes, sourcePath) {
  const buf = Buffer.from(bytes);
  const signature = buf.subarray(0, 12);
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (signature.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (signature.subarray(0, 4).toString('ascii') === 'RIFF' && signature.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  const gif = signature.subarray(0, 6).toString('ascii');
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif';
  if (signature.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = signature.subarray(8, 12).toString('ascii');
    if (brand.startsWith('avi')) return 'image/avif';
  }
  const head = buf.subarray(0, 512).toString('utf8').trimStart();
  if (/^\s*<\?xml\b/i.test(head) || sourcePath.toLowerCase().endsWith('.svg')) {
    if (/<svg[\s>]/i.test(head)) return 'image/svg+xml';
  }
  throw new Error(`Unsupported or unrecognized image format for ${sourcePath}`);
}

function correctedFilename(sourcePath, mimeType) {
  const extension = MIME_EXTENSIONS.get(mimeType);
  if (!extension) throw new Error(`No extension mapping for ${mimeType}`);
  const rawName = decodeURIComponent(sourcePath.split('/').pop() || 'asset');
  const stem = rawName.replace(/\.[A-Za-z0-9]{1,8}$/, '') || 'asset';
  return `${stem.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 100) || 'asset'}.${extension}`;
}

async function downloadAssets(sourceBase, refs, cacheRoot) {
  const directory = join(cacheRoot, 'assets');
  mkdirSync(directory, { recursive: true });
  const assets = [];
  const usedNames = new Set();
  for (const ref of refs.values()) {
    await sleep(120);
    const url = new URL(ref.sourcePath, `${sourceBase}/`).toString();
    const res = await fetch(url, { headers: { 'user-agent': USER_AGENT } });
    if (!res.ok) throw new Error(`Asset download failed: ${url} -> ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const mimeType = sniffImageMime(bytes, ref.sourcePath);
    let fileName = correctedFilename(ref.sourcePath, mimeType);
    if (usedNames.has(fileName)) {
      const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 8);
      fileName = fileName.replace(/(\.[^.]+)$/, `-${hash}$1`);
    }
    usedNames.add(fileName);
    writeFileSync(join(directory, fileName), bytes);
    assets.push({
      sourcePath: ref.sourcePath,
      fileName,
      mimeType,
      alt: ref.alt,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
  }
  return assets;
}

function createTargetClient(baseUrl) {
  let cookie = '';
  let csrfToken = '';

  async function request(path, init = {}) {
    const headers = {
      accept: 'application/json',
      origin: baseUrl,
      'user-agent': USER_AGENT,
      ...init.headers,
    };
    if (cookie && !init.withoutSession) headers.cookie = cookie;
    if (!init.withoutSession && csrfToken && (init.method || 'GET') !== 'GET') {
      headers['x-csrf-token'] = csrfToken;
    }
    const response = await fetch(`${baseUrl}${path}`, {
      method: init.method || 'GET',
      headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
      redirect: 'manual',
    });
    const text = await response.text();
    let json;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
    if (!response.ok) {
      throw new Error(`${init.method || 'GET'} ${path} -> ${response.status} ${text.slice(0, 500)}`);
    }
    return { response, json, text };
  }

  function jsonBody(value) {
    return JSON.stringify(value);
  }

  async function login(email, password) {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        origin: baseUrl,
        'user-agent': USER_AGENT,
      },
      body: jsonBody({ email, password }),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Login failed: ${response.status} ${text.slice(0, 400)}`);
    const body = JSON.parse(text);
    const rawCookies =
      typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : [response.headers.get('set-cookie')].filter(Boolean);
    cookie = rawCookies
      .map((value) => value.split(';')[0])
      .filter(Boolean)
      .join('; ');
    csrfToken = body.csrfToken || '';
    if (!cookie || !csrfToken) throw new Error('Login succeeded without a session cookie or CSRF token');
    return body;
  }

  async function api(path, options = {}) {
    const method = options.method || 'GET';
    const body = options.form
      ? options.form
      : options.body !== undefined
        ? jsonBody(options.body)
        : undefined;
    const headers = {};
    if (options.body !== undefined && !options.form) headers['content-type'] = 'application/json';
    return request(path, { method, body, headers });
  }

  async function logout() {
    await api('/api/auth/logout', { method: 'POST', body: {} });
  }

  return { login, api, logout, get baseUrl() { return baseUrl; } };
}

async function uploadAssets(client, sourceBase, assets, cacheRoot) {
  const results = new Map();
  const directory = join(cacheRoot, 'assets');
  for (const asset of assets) {
    const bytes = readFileSync(join(directory, asset.fileName));
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: asset.mimeType }), asset.fileName);
    if (asset.alt) form.append('altText', asset.alt);
    form.append('description', `Migrated from ${sourceBase}${asset.sourcePath}`);
    const { json } = await client.api('/api/media', { method: 'POST', form });
    if (!json?.media?.url) throw new Error(`Media upload returned no URL for ${asset.sourcePath}`);
    results.set(asset.sourcePath, {
      ...asset,
      mediaId: json.media.id,
      mediaUrl: json.media.url,
      deduplicated: Boolean(json.deduplicated),
    });
    console.log(
      `[media] ${asset.sourcePath} -> ${json.media.url} (${asset.mimeType}, ${asset.bytes} bytes${json.deduplicated ? ', deduplicated' : ''})`,
    );
  }
  return results;
}

function replaceAssetUrls(text, assetResults, sourceOrigin) {
  let output = String(text || '');
  const entries = [...assetResults.entries()].sort((left, right) => right[0].length - left[0].length);
  for (const [sourcePath, result] of entries) {
    output = output.split(`${sourceOrigin}${sourcePath}`).join(result.mediaUrl);
    output = output.split(sourcePath).join(result.mediaUrl);
  }
  return output;
}

function htmlText(value) {
  return String(value ?? '').replace(/\s+/g, ' ');
}

function escapeXmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlAttr(value) {
  return escapeXmlText(value).replace(/"/g, '&quot;');
}

function isElement(node) {
  return node && node.nodeType === 1;
}

function isTextNode(node) {
  return node && node.nodeType === 3;
}

function tagName(node) {
  return String(node.tagName || node.localName || '').toLowerCase();
}

function renderInline(parent) {
  let out = '';
  for (const node of parent.childNodes) {
    if (isTextNode(node)) {
      out += escapeXmlText(htmlText(node.textContent));
      continue;
    }
    if (!isElement(node)) continue;
    const tag = tagName(node);
    const inner = renderInline(node);
    if (tag === 'a') {
      const href = String(node.getAttribute('href') || '').trim();
      const safe =
        href.startsWith('https://') ||
        href.startsWith('http://') ||
        href.startsWith('mailto:') ||
        (href.startsWith('/') && !href.startsWith('//')) ||
        href.startsWith('#');
      out += safe && href ? `<a href="${escapeXmlAttr(href)}">${inner}</a>` : inner;
    } else if (tag === 'strong' || tag === 'b') {
      out += `<b>${inner}</b>`;
    } else if (tag === 'em' || tag === 'i') {
      out += `<i>${inner}</i>`;
    } else if (tag === 'code') {
      out += `<code>${inner}</code>`;
    } else if (tag === 'br') {
      out += '<br/>';
    } else if (tag === 'img') {
      const src = String(node.getAttribute('src') || '').trim();
      const alt = String(node.getAttribute('alt') || '');
      if (src) out += `<img src="${escapeXmlAttr(src)}" alt="${escapeXmlAttr(alt)}"/>`;
    } else {
      out += inner;
    }
  }
  return out;
}

function renderListItem(item) {
  const blockChildren = [...item.children].some((child) =>
    ['p', 'ul', 'ol', 'blockquote', 'pre'].includes(tagName(child)),
  );
  if (!blockChildren) return `<li><p>${renderInline(item)}</p></li>`;
  return `<li>${renderBlocks(item).join('')}</li>`;
}

function renderBlocks(parent) {
  const out = [];
  for (const node of parent.childNodes) {
    if (isTextNode(node)) {
      const text = htmlText(node.textContent).trim();
      if (text) out.push(`<p>${escapeXmlText(text)}</p>`);
      continue;
    }
    if (!isElement(node)) continue;
    const tag = tagName(node);
    if (/^h[1-6]$/.test(tag)) {
      out.push(`<${tag}>${renderInline(node)}</${tag}>`);
    } else if (tag === 'p') {
      out.push(`<p>${renderInline(node)}</p>`);
    } else if (tag === 'ul' || tag === 'ol') {
      const items = [...node.children]
        .filter((child) => tagName(child) === 'li')
        .map((child) => renderListItem(child))
        .join('');
      out.push(`<${tag}>${items}</${tag}>`);
    } else if (tag === 'blockquote') {
      const inner = renderBlocks(node).join('');
      out.push(`<blockquote>${inner || `<p>${renderInline(node)}</p>`}</blockquote>`);
    } else if (tag === 'pre') {
      out.push(`<p>${escapeXmlText(node.textContent || '')}</p>`);
    } else {
      const text = renderInline(node);
      if (text.trim()) out.push(`<p>${text}</p>`);
    }
  }
  return out;
}

function htmlToLiteXml(html) {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  const body = document.body;
  const blocks = body ? renderBlocks(body) : [];
  if (blocks.length === 0) throw new Error('About page HTML produced an empty document');
  return `<doc>${blocks.join('\n')}</doc>`;
}

function sqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function assertIsoTimestamp(value, label) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(text)) {
    throw new Error(`${label} is not an ISO-8601 timestamp: ${text}`);
  }
  return text;
}

function runWrangler(args) {
  const result = spawnSync(
    process.execPath,
    ['scripts/run-local.mjs', 'wrangler', ...args],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Wrangler failed (${args.join(' ')}):\n${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

function parseWranglerJson(output) {
  // oxlint-disable-next-line eslint/no-control-regex -- strip ANSI escape colors from CLI output
  const cleaned = String(output).replace(/\u001b\[[0-9;]*m/g, '');
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error(`Could not parse D1 JSON output: ${cleaned.slice(0, 300)}`);
  return JSON.parse(cleaned.slice(start, end + 1));
}

function syncTimestamps(posts, sourceCategories, dbConfig, cacheRoot) {
  const statements = [
    '-- Preserve source createdAt values verbatim (ISO-8601 TEXT, including +08:00).',
  ];
  for (const post of posts) {
    const createdAt = assertIsoTimestamp(post.sourceCreatedAt, `post ${post.sourceId} created`);
    statements.push(
      `UPDATE posts SET created_at = ${sqlString(createdAt)}, updated_at = ${sqlString(createdAt)}, published_at = ${sqlString(createdAt)} WHERE id = ${sqlString(post.postId)};`,
      `UPDATE post_revisions SET created_at = ${sqlString(createdAt)} WHERE post_id = ${sqlString(post.postId)};`,
    );
  }
  for (const category of sourceCategories) {
    if (!category.created_at) continue;
    const createdAt = assertIsoTimestamp(category.created_at, `category ${category.name} created_at`);
    statements.push(
      `UPDATE categories SET created_at = ${sqlString(createdAt)} WHERE name = ${sqlString(category.name)};`,
    );
  }
  const sqlPath = join(cacheRoot, 'source-timestamps.sql');
  writeFileSync(sqlPath, `${statements.join('\n')}\n`);
  const sqlOutput = runWrangler([
    'd1',
    'execute',
    'DB',
    '--remote',
    '--config',
    dbConfig,
    '--file',
    sqlPath,
    '--json',
  ]);
  void sqlOutput;

  const postIds = posts.map((post) => sqlString(post.postId)).join(', ');
  const verify = parseWranglerJson(
    runWrangler([
      'd1',
      'execute',
      'DB',
      '--remote',
      '--config',
      dbConfig,
      '--command',
      `SELECT id, created_at, updated_at, published_at FROM posts WHERE id IN (${postIds})`,
      '--json',
    ]),
  );
  const rows = verify[0]?.results || [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const post of posts) {
    const row = byId.get(post.postId);
    if (!row) throw new Error(`Post ${post.postId} missing during timestamp verification`);
    for (const field of ['created_at', 'updated_at', 'published_at']) {
      if (row[field] !== post.sourceCreatedAt) {
        throw new Error(
          `Timestamp mismatch for post ${post.postId} ${field}: ${row[field]} !== ${post.sourceCreatedAt}`,
        );
      }
    }
  }

  const categoryVerify = parseWranglerJson(
    runWrangler([
      'd1',
      'execute',
      'DB',
      '--remote',
      '--config',
      dbConfig,
      '--command',
      'SELECT name, created_at FROM categories',
      '--json',
    ]),
  );
  const categoryRows = categoryVerify[0]?.results || [];
  for (const category of sourceCategories) {
    if (!category.created_at) continue;
    const row = categoryRows.find((item) => item.name === category.name);
    if (row && row.created_at !== category.created_at) {
      throw new Error(
        `Category timestamp mismatch for ${category.name}: ${row.created_at} !== ${category.created_at}`,
      );
    }
  }
}

async function importToTarget(options, source, cacheRoot) {
  const email = process.env.TARGET_ADMIN_EMAIL;
  const password = process.env.TARGET_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('TARGET_ADMIN_EMAIL and TARGET_ADMIN_PASSWORD are required for a real migration');
  }
  const targetBase = trimBaseUrl(options.target, '--target');
  const client = createTargetClient(targetBase);
  await client.login(email, password);

  const assets = await downloadAssets(options.source, source.assetRefs, cacheRoot);
  const uploaded = await uploadAssets(client, options.source, assets, cacheRoot);
  const posts = [];
  let pageResult = null;
  let issuedToken = null;

  try {
    const { json: createdToken } = await client.api('/api/admin/api-tokens', {
      method: 'POST',
      body: {
        name: `yogofor-migration-${new Date().toISOString().slice(0, 10)}`,
        scopes: ['posts:write'],
        expiresInDays: 1,
      },
    });
    issuedToken = createdToken.token;
    if (!issuedToken?.token) throw new Error('API token issuance returned no plaintext token');

    for (const article of source.articles) {
      const slug = POST_SLUGS.get(Number(article.id)) || `yogofor-${article.id}`;
      const markdown = replaceAssetUrls(article.content, uploaded, source.sourceOrigin);
      const importResponse = await fetch(`${targetBase}/api/import/obsidian`, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: `Bearer ${issuedToken.token}`,
          'user-agent': USER_AGENT,
        },
        body: JSON.stringify({
          vault: 'yogofor.top',
          path: `articles/${article.id}-${slug}.md`,
          markdown,
          mtime: article.created,
          title: article.title,
          slug,
          ...(article.category_name ? { category: article.category_name } : {}),
          ...(Array.isArray(article.tags) && article.tags.length
            ? { tags: article.tags.map((tag) => tag.tag_name).filter(Boolean) }
            : {}),
        }),
      });
      const importText = await importResponse.text();
      if (!importResponse.ok) {
        throw new Error(
          `Import failed for source article ${article.id}: ${importResponse.status} ${importText.slice(0, 500)}`,
        );
      }
      const imported = JSON.parse(importText);
      const post = imported.post;
      if (!post?.id) throw new Error(`Import returned no post for source article ${article.id}`);

      const coverUrl = article.cover_image
        ? uploaded.get(normalizeAssetPath(article.cover_image, source.sourceOrigin) || '')?.mediaUrl
        : undefined;
      const needsMetadata = Boolean(article.description || coverUrl);
      if (imported.action === 'created' || post.status !== 'published') {
        if (needsMetadata) {
          await client.api(`/api/posts/${encodeURIComponent(post.id)}`, {
            method: 'PUT',
            body: {
              metadata: {
                ...(article.description ? { excerpt: String(article.description).slice(0, 1000) } : {}),
                ...(coverUrl ? { coverImage: coverUrl } : {}),
              },
            },
          });
        }
        await client.api(`/api/posts/${encodeURIComponent(post.id)}/publish`, {
          method: 'POST',
          body: {},
        });
      }

      posts.push({
        sourceId: Number(article.id),
        postId: post.id,
        title: article.title,
        slug: post.slug || slug,
        sourceCreatedAt: article.created,
        sourceUpdatedAt: article.updated ?? null,
        sourceType: 'markdown',
        sourceUrl: `${options.source.replace(/\/+$/, '')}/articles/${article.id}`,
        importAction: imported.action,
        warnings: Array.isArray(imported.warnings) ? imported.warnings : [],
        coverImage: coverUrl || null,
      });
      console.log(
        `[post] ${article.id} "${article.title}" -> ${post.id} /${post.slug || slug} (${imported.action})`,
      );
    }

    const aboutHtml = replaceAssetUrls(source.about.content, uploaded, source.sourceOrigin);
    const aboutLitexml = htmlToLiteXml(aboutHtml);
    const aboutSchema = {
      version: 1,
      title: source.about.name || 'About',
      sections: [
        {
          type: 'richText',
          litexml: aboutLitexml,
          width: 'standard',
          spacing: 'normal',
        },
      ],
    };
    const { json: existingPages } = await client.api('/api/pages');
    const existingAbout = (existingPages.pages || []).find((page) => page.slug === 'about');
    let aboutPageId;
    if (existingAbout) {
      aboutPageId = existingAbout.id;
      await client.api(`/api/pages/${encodeURIComponent(aboutPageId)}`, {
        method: 'PUT',
        body: { title: aboutSchema.title, schema: aboutSchema },
      });
    } else {
      const created = await client.api('/api/pages', {
        method: 'POST',
        body: { title: aboutSchema.title, slug: 'about', schema: aboutSchema },
      });
      aboutPageId = created.json?.page?.id;
      if (!aboutPageId) throw new Error('About page creation returned no page id');
    }
    await client.api(`/api/pages/${encodeURIComponent(aboutPageId)}/publish`, {
      method: 'POST',
      body: {},
    });
    pageResult = {
      sourceId: source.about.id,
      pageId: aboutPageId,
      title: aboutSchema.title,
      slug: 'about',
      sourceType: source.about.type || 'markdown',
      litexmlBytes: Buffer.byteLength(aboutLitexml, 'utf8'),
    };
    console.log(`[page] ${source.about.name} -> ${aboutPageId} /pages/about (${pageResult.sourceType})`);

    if (options.dbConfig) {
      console.log('[d1] aligning imported timestamps with source values ...');
      syncTimestamps(posts, source.categories, options.dbConfig, cacheRoot);
      console.log('[d1] timestamps verified');
    } else {
      console.warn('[d1] --db-config not provided; source timestamps were not aligned');
    }
  } finally {
    if (issuedToken?.id) {
      try {
        await client.api(`/api/admin/api-tokens/${encodeURIComponent(issuedToken.id)}`, {
          method: 'DELETE',
        });
        console.log('[auth] temporary import token revoked');
      } catch (error) {
        console.warn(
          `[auth] could not revoke temporary import token: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    try {
      await client.logout();
    } catch (error) {
      console.warn(`[auth] logout failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    targetBase,
    posts,
    about: pageResult,
    assets: [...uploaded.values()].map((asset) => ({
      sourcePath: asset.sourcePath,
      fileName: asset.fileName,
      mimeType: asset.mimeType,
      bytes: asset.bytes,
      sha256: asset.sha256,
      mediaId: asset.mediaId,
      mediaUrl: asset.mediaUrl,
      deduplicated: asset.deduplicated,
    })),
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  options.source = trimBaseUrl(options.source, '--source');
  const cacheRoot = resolve(ROOT, options.cacheDir);
  mkdirSync(cacheRoot, { recursive: true });

  const source = await crawlSource(options.source);
  console.log(
    `[crawl] articles=${source.articles.length}, categories=${source.categories.length}, tags=${source.tags.length}, about=${source.about?.name || 'missing'}, localAssets=${source.assetRefs.size}`,
  );

  if (options.dryRun) {
    console.log('[plan] source articles:');
    for (const article of source.articles) {
      const slug = POST_SLUGS.get(Number(article.id)) || `yogofor-${article.id}`;
      console.log(
        `  #${article.id} -> /${slug} | created=${article.created} | category=${article.category_name ?? '-'} | tags=${(article.tags || []).map((tag) => tag.tag_name).join(',') || '-'}`,
      );
    }
    console.log('[plan] local assets:');
    for (const ref of source.assetRefs.values()) {
      console.log(`  ${ref.sourcePath}${ref.alt ? ` | alt=${ref.alt}` : ''}`);
    }
    console.log('[plan] about:', `id=${source.about?.id}, name=${source.about?.name}, type=${source.about?.type}`);
    console.log('[plan] dry run only; no target writes were made');
    return;
  }

  const result = await importToTarget(options, source, cacheRoot);
  const report = {
    generatedAt: new Date().toISOString(),
    source: options.source,
    target: result.targetBase,
    articles: result.posts,
    about: result.about,
    assets: result.assets,
    sourceCategories: source.categories,
    sourceTags: source.tags,
    sourceSettings: {
      title: source.settings.title,
      ltitle: source.settings.ltitle,
      introduction: source.settings.introduction,
      bio: source.settings.bio,
      personName: source.settings.personName,
      github: source.settings.github,
      avatar: source.settings.avatar,
      background: source.settings.background,
      footer: source.settings.footer,
    },
  };
  const reportPath = join(cacheRoot, 'report.json');
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`[done] imported ${result.posts.length} articles, About page and ${result.assets.length} assets`);
  console.log(`[done] report: ${reportPath}`);
}

try {
  await main();
} catch (error) {
  console.error(`[migrate-yogofor] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
