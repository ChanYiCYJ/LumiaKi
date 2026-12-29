import type { SerializedEditorState } from 'lexical';

export interface TocEntry {
  id: string;
  text: string;
  level: number;
}

type JsonRecord = Record<string, unknown>;

const BLOCK_CONTAINERS = new Set([
  'root',
  'quote',
  'rich-quote',
  'list',
  'listitem',
  'table',
  'tablerow',
  'tablecell',
  'details',
  'grid-container',
  'alert-quote',
  'banner',
  'nested-doc',
  'steps',
  'poll',
  'chat',
]);

const CONTAINER_STATES = new Set(['alert-quote', 'banner', 'nested-doc']);

const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/g;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isEditorState(value: unknown): value is SerializedEditorState {
  if (!isRecord(value) || !isRecord(value.root)) return false;
  return value.root.type === 'root' && Array.isArray(value.root.children);
}

function textFromImages(images: unknown): string {
  if (!Array.isArray(images)) return '';
  return images
    .map((image) => {
      if (!isRecord(image)) return '';
      return [image.alt, image.altText, image.caption, image.title]
        .filter((part): part is string => typeof part === 'string' && part.length > 0)
        .join(' ');
    })
    .filter(Boolean)
    .join('\n');
}

function extractNodeText(node: unknown): string {
  if (!isRecord(node)) return '';
  if (node.type === 'comment') return '';
  if (node.type === 'text' && typeof node.text === 'string') return node.text;
  if (node.type === 'linebreak') return '\n';
  if (node.type === 'tab') return '\t';

  const parts: string[] = [];
  const children = Array.isArray(node.children) ? node.children : [];
  const separator = BLOCK_CONTAINERS.has(String(node.type)) ? '\n' : '';
  if (children.length > 0) {
    parts.push(children.map(extractNodeText).join(separator));
  }

  if (CONTAINER_STATES.has(String(node.type)) && isRecord(node.content) && isRecord(node.content.root)) {
    parts.push(extractNodeText(node.content.root));
  }

  switch (node.type) {
    case 'code-block':
      if (typeof node.code === 'string') parts.push(node.code);
      break;
    case 'code-snippet':
      if (Array.isArray(node.files)) {
        for (const file of node.files) {
          if (isRecord(file) && typeof file.code === 'string') parts.push(file.code);
        }
      }
      break;
    case 'mermaid':
      if (typeof node.diagram === 'string') parts.push(node.diagram);
      break;
    case 'katex-block':
    case 'katex-inline':
      if (typeof node.equation === 'string') parts.push(node.equation);
      break;
    case 'image':
      for (const key of ['altText', 'alt', 'caption']) {
        if (typeof node[key] === 'string') parts.push(node[key] as string);
      }
      break;
    case 'gallery':
      parts.push(textFromImages(node.images));
      break;
    case 'link-card':
      for (const key of ['title', 'description']) {
        if (typeof node[key] === 'string') parts.push(node[key] as string);
      }
      break;
    case 'mention':
      for (const key of ['displayName', 'handle', 'platform']) {
        if (typeof node[key] === 'string') parts.push(node[key] as string);
      }
      break;
    case 'details':
      if (typeof node.summary === 'string') parts.unshift(node.summary);
      break;
    case 'steps':
      if (Array.isArray(node.steps)) {
        for (const step of node.steps) {
          if (!isRecord(step)) continue;
          if (typeof step.title === 'string') parts.push(step.title);
          if (typeof step.content === 'string') parts.push(step.content);
        }
      }
      break;
    default:
      break;
  }

  return parts.filter((part) => part.length > 0).join('\n');
}

export function extractPlainText(state: SerializedEditorState | null | undefined): string {
  if (!state || !isRecord(state.root)) return '';
  return extractNodeText(state.root)
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Matches Haklex's heading id algorithm in `renderBuiltinNode.ts` so TOC links
 * land on the ids emitted by RichRenderer, including duplicate headings.
 */
export function textToSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replaceAll(/[^\s\w\u3000-\u9FFF\uAC00-\uD7AF\uFF00-\uFFEF-]/g, '')
    .replaceAll(/[\s_]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
}

function claimSlug(base: string, claimed: Map<string, number>): string {
  if (!base) return '';
  let count = claimed.get(base) ?? 0;
  let slug = count === 0 ? base : `${base}-${count}`;
  while (count > 0 && claimed.has(slug)) {
    count += 1;
    slug = `${base}-${count}`;
  }
  claimed.set(base, count + 1);
  if (slug !== base) claimed.set(slug, Math.max(claimed.get(slug) ?? 0, 1));
  return slug;
}

function headingText(node: JsonRecord): string {
  const children = Array.isArray(node.children) ? node.children : [];
  return children
    .map((child) => {
      if (!isRecord(child)) return '';
      if (typeof child.text === 'string') return child.text;
      if (Array.isArray(child.children)) return headingText(child);
      return '';
    })
    .join('')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

export function buildToc(state: SerializedEditorState | null | undefined): TocEntry[] {
  const entries: TocEntry[] = [];
  if (!state || !isRecord(state.root)) return entries;

  const claimed = new Map<string, number>();
  const walk = (node: unknown) => {
    if (!isRecord(node)) return;
    if (node.type === 'heading' && typeof node.tag === 'string') {
      const level = Number.parseInt(node.tag.slice(1), 10);
      const text = headingText(node);
      const id = claimSlug(textToSlug(text), claimed);
      if (id && text && level >= 1 && level <= 4) {
        entries.push({ id, text, level });
      }
    }
    if (Array.isArray(node.children)) node.children.forEach(walk);
    if (isRecord(node.content) && isRecord(node.content.root)) walk(node.content.root);
  };

  walk(state.root);
  return entries;
}

export function estimateReadingMinutes(text: string): number {
  const cjkCount = text.match(CJK_RE)?.length ?? 0;
  const latinText = text.replaceAll(CJK_RE, ' ');
  const wordCount = latinText.match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g)?.length ?? 0;
  return Math.max(1, Math.ceil(cjkCount / 300 + wordCount / 200));
}

export function summarize(text: string, maxLength = 160): string {
  const compact = text.replaceAll(/\s+/g, ' ').trim();
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}
