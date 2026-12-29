import { createHeadlessEditor } from '@lexical/headless';
import { $generateNodesFromMarkdownString, TRANSFORMERS } from '@lexical/markdown';
import { allHeadlessNodes } from '@haklex/rich-headless';
import { $getRoot, $parseSerializedNode, type SerializedLexicalNode } from 'lexical';
import { BadRequestError } from '../http/errors';

export interface ImportWarning {
  code: string;
  message: string;
}

export interface FrontmatterResult {
  data: Record<string, string | string[] | number | boolean>;
  body: string;
}

type FrontmatterValue = string | string[] | number | boolean;

const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const IMAGE_LINE_RE = /^[ \t]*!\[([^\]]*)\]\(([^)\s]+)\)[ \t]*$/;

/** 逐行遍历，跳过围栏代码块内部，避免改写代码示例里的语法。 */
function mapLinesOutsideFences(
  markdown: string,
  handlers: {
    onText: (chunk: string) => string;
    onLine?: (line: string) => string | null;
  },
): string {
  const parts: string[] = [];
  let buffer: string[] = [];
  let fence: { char: string; length: number } | null = null;

  const flush = () => {
    if (!buffer.length) return;
    parts.push(handlers.onText(buffer.join('\n')));
    buffer = [];
  };

  for (const line of markdown.split('\n')) {
    const match = FENCE_RE.exec(line);
    if (fence) {
      parts.push(line);
      if (match && match[1]![0] === fence.char && match[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (match) {
      flush();
      fence = { char: match[1]![0]!, length: match[1]!.length };
      parts.push(line);
      continue;
    }
    const replaced = handlers.onLine?.(line);
    if (replaced !== undefined && replaced !== null) {
      buffer.push(replaced);
      continue;
    }
    buffer.push(line);
  }
  flush();
  return parts.join('\n');
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function coerceScalar(value: string): FrontmatterValue {
  const text = stripQuotes(value);
  if (/^(true|false)$/i.test(text)) return text.toLowerCase() === 'true';
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if (text.startsWith('[') && text.endsWith(']')) {
    return text
      .slice(1, -1)
      .split(',')
      .map((item) => stripQuotes(item))
      .filter((item) => item.length > 0);
  }
  return text;
}

function parseFrontmatterBlock(raw: string): Record<string, FrontmatterValue> {
  const data: Record<string, FrontmatterValue> = {};
  let listKey: string | null = null;
  let listBuffer: string[] = [];

  const flushList = () => {
    if (listKey && listBuffer.length) data[listKey] = [...listBuffer];
    listKey = null;
    listBuffer = [];
  };

  for (const line of raw.split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const listItem = /^\s*-\s+(.*)$/.exec(line);
    if (listItem && listKey) {
      listBuffer.push(stripQuotes(listItem[1] ?? ''));
      continue;
    }
    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!pair) continue;
    flushList();
    const key = pair[1]!;
    const value = (pair[2] ?? '').trim();
    if (!value) {
      listKey = key;
      continue;
    }
    data[key] = coerceScalar(value);
  }
  flushList();
  return data;
}

/** 分离 YAML frontmatter；只解析标量、内联数组与 `- item` 列表。 */
export function splitFrontmatter(markdown: string): FrontmatterResult {
  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---[ \t]*\n?/.exec(normalized);
  if (!match) return { data: {}, body: normalized };
  return { data: parseFrontmatterBlock(match[1] ?? ''), body: normalized.slice(match[0].length) };
}

function resolveAssetUrl(name: string, assets: Record<string, string>): string | null {
  const trimmed = name.trim();
  const candidates = [trimmed, trimmed.replace(/^\.\//, ''), trimmed.replace(/^\/+/, '')];
  for (const candidate of candidates) {
    const direct = assets[candidate];
    if (direct) return direct;
  }
  const base = trimmed.split('/').pop();
  if (base) {
    for (const [key, url] of Object.entries(assets)) {
      if (key.split('/').pop() === base) return url;
    }
  }
  return null;
}

/** 只有正文第一个非空行是 H1 且与标题一致时才去掉，避免渲染出重复标题。 */
export function stripLeadingHeading(body: string, title: string): string {
  const lines = body.split('\n');
  const index = lines.findIndex((line) => line.trim().length > 0);
  if (index < 0) return body;
  const match = /^#[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(lines[index] ?? '');
  if (!match || match[1]?.trim() !== title.trim()) return body;
  lines.splice(index, 1);
  return lines.join('\n');
}

export function dedupeWarnings(warnings: ImportWarning[]): ImportWarning[] {
  const seen = new Set<string>();
  return warnings.filter((warning) => {
    if (seen.has(warning.code)) return false;
    seen.add(warning.code);
    return true;
  });
}

/**
 * 把 Obsidian 专有语法降级为 CommonMark：
 * - `![[img.png]]` → 标准图片语法（需要 assets 提供媒体 URL）
 * - `[[note|别名]]` → 纯文本别名
 * - `> [!note]` callout → 普通引用
 * - `%%注释%%` → 删除
 * - `==高亮==` → 粗体
 * 围栏代码块内部一律不改写。
 */
export function normalizeObsidianMarkdown(
  markdown: string,
  assets: Record<string, string> = {},
): { markdown: string; warnings: ImportWarning[] } {
  const warnings: ImportWarning[] = [];

  const normalized = mapLinesOutsideFences(markdown, {
    onLine: (line) => {
      const callout = /^>\s*\[!([A-Za-z-]+)\][+-]?\s*(.*)$/.exec(line);
      if (!callout) return null;
      const type = (callout[1] ?? '').toLowerCase();
      const title = (callout[2] ?? '').trim();
      warnings.push({
        code: 'callout_downgraded',
        message: `Obsidian callout「${type}」已降级为普通引用块`,
      });
      return title ? `> **${title}**` : '>';
    },
    onText: (chunk) => {
      let text = chunk;
      text = text.replace(/%%[\s\S]*?%%/g, '');
      text = text.replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_full, rawName: string) => {
        const name = rawName.trim();
        const url = resolveAssetUrl(name, assets);
        if (!url) {
          warnings.push({
            code: 'image_missing',
            message: `附件「${name}」没有对应的媒体 URL，已降级为纯文本`,
          });
          return `\n\n[附件缺失: ${name}]\n\n`;
        }
        const alt = (name.split('/').pop() ?? name).replace(/[[\]]/g, '');
        return `\n\n![${alt}](${url})\n\n`;
      });
      text = text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_full, target: string, alias?: string) => {
        return (alias ?? target).trim();
      });
      text = text.replace(/==([^=\n]+)==/g, '**$1**');
      return text;
    },
  });

  return { markdown: normalized, warnings: dedupeWarnings(warnings) };
}

type MarkdownSegment =
  | { kind: 'markdown'; text: string }
  | { kind: 'image'; src: string; alt: string };

/** 把正文切成「Markdown 片段」与独占一行的图片，图片将由图片节点承载。 */
export function segmentMarkdown(markdown: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = [];
  let buffer: string[] = [];
  let fence: { char: string; length: number } | null = null;

  const flush = () => {
    if (!buffer.length) return;
    const text = buffer.join('\n');
    buffer = [];
    if (text.trim()) segments.push({ kind: 'markdown', text });
  };

  for (const line of markdown.split('\n')) {
    const match = FENCE_RE.exec(line);
    if (fence) {
      buffer.push(line);
      if (match && match[1]![0] === fence.char && match[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (match) {
      fence = { char: match[1]![0]!, length: match[1]!.length };
      buffer.push(line);
      continue;
    }
    const image = IMAGE_LINE_RE.exec(line);
    if (image) {
      flush();
      segments.push({ kind: 'image', alt: image[1] ?? '', src: image[2] ?? '' });
      continue;
    }
    buffer.push(line);
  }
  flush();
  return segments;
}

/**
 * Markdown → Lexical SerializedEditorState。
 * 解析交给 `@lexical/markdown` 的现成 transformer，不另写解析器；
 * 图片作为块级节点直接插入，避免与行内文本转换器混用。
 */
export async function markdownToLexicalState(markdown: string): Promise<unknown> {
  const segments = segmentMarkdown(markdown);
  if (!segments.length) throw new BadRequestError('Markdown 正文为空');

  const editor = createHeadlessEditor({ nodes: allHeadlessNodes });
  editor.update(
    () => {
      const root = $getRoot();
      root.clear();
      for (const segment of segments) {
        if (segment.kind === 'markdown') {
          for (const node of $generateNodesFromMarkdownString(segment.text, TRANSFORMERS)) {
            root.append(node);
          }
          continue;
        }
        const image = $parseSerializedNode({
          type: 'image',
          version: 1,
          src: segment.src,
          altText: segment.alt,
        } as unknown as SerializedLexicalNode);
        root.append(image);
      }
      if (root.getChildrenSize() === 0) {
        root.append($parseSerializedNode({ type: 'paragraph', version: 1 } as unknown as SerializedLexicalNode));
      }
    },
    { discrete: true },
  );

  const state = editor.getEditorState().toJSON();
  const children = (state as { root?: { children?: unknown[] } }).root?.children;
  if (!Array.isArray(children) || children.length === 0) {
    throw new BadRequestError('Markdown 未产生可导入的正文');
  }
  return state;
}
