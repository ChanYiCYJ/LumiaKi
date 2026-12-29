export type MarkdownInline =
  | { type: 'text'; value: string }
  | { type: 'break' }
  | { type: 'code'; value: string }
  | { type: 'strong'; children: MarkdownInline[] }
  | { type: 'em'; children: MarkdownInline[] }
  | { type: 'del'; children: MarkdownInline[] }
  | { type: 'link'; href: string; children: MarkdownInline[] }
  | { type: 'image'; src: string; alt: string };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'code'; language: string; value: string }
  | { type: 'quote'; blocks: MarkdownBlock[] }
  | { type: 'hr' }
  | {
      type: 'list';
      ordered: boolean;
      start: number;
      items: string[];
    }
  | { type: 'table'; headers: string[]; rows: string[][] };

const SAFE_LINK_PROTOCOL = /^(?:https?:|mailto:)/i;
const SAFE_IMAGE_PROTOCOL = /^(?:https?:)/i;

/**
 * Markdown is model output, so URLs are parsed here before React ever sees
 * them. Raw HTML is never turned into elements; it stays plain text.
 */
export function safeMarkdownUrl(raw: string, kind: 'link' | 'image' = 'link'): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  if (value.startsWith('#')) return kind === 'link' ? value : null;
  if (kind === 'image') return SAFE_IMAGE_PROTOCOL.test(value) ? value : null;
  return SAFE_LINK_PROTOCOL.test(value) ? value : null;
}

const INLINE_TOKEN =
  /(`[^`\n]+`|!\[[^\]]*\]\([^)\n]+\)|\[[^\]]+\]\([^)\n]+\)|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*)/g;

function safeInlineText(value: string): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  const lines = value.split('\n');
  lines.forEach((line, index) => {
    if (index > 0) out.push({ type: 'break' });
    if (line) out.push({ type: 'text', value: line });
  });
  return out;
}

function splitDestination(raw: string): { url: string; title: string | null } {
  const trimmed = raw.trim();
  const match = /^(\S+)(?:\s+["']([^"']*)["'])?$/.exec(trimmed);
  if (!match) return { url: trimmed, title: null };
  return { url: match[1] ?? trimmed, title: match[2] ?? null };
}

export function parseMarkdownInline(source: string): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  // A fresh regex per call is required because this function recurses for
  // strong/em/link children; a shared global regex would have its lastIndex
  // overwritten by the recursive call and loop forever.
  const tokenPattern = new RegExp(INLINE_TOKEN.source, INLINE_TOKEN.flags);
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(source)) !== null) {
    if (match.index > lastIndex) {
      out.push(...safeInlineText(source.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith('`')) {
      out.push({ type: 'code', value: token.slice(1, -1) });
    } else if (token.startsWith('![')) {
      const parts = /^!\[([^\]]*)\]\(([^)\n]+)\)$/.exec(token);
      if (parts) {
        const { url } = splitDestination(parts[2] ?? '');
        const safe = safeMarkdownUrl(url, 'image');
        if (safe) out.push({ type: 'image', src: safe, alt: parts[1] ?? '' });
        else out.push({ type: 'text', value: token });
      } else {
        out.push({ type: 'text', value: token });
      }
    } else if (token.startsWith('[')) {
      const parts = /^\[([^\]]+)\]\(([^)\n]+)\)$/.exec(token);
      if (parts) {
        const { url } = splitDestination(parts[2] ?? '');
        const safe = safeMarkdownUrl(url, 'link');
        if (safe) {
          out.push({
            type: 'link',
            href: safe,
            children: parseMarkdownInline(parts[1] ?? ''),
          });
        } else {
          out.push({ type: 'text', value: token });
        }
      } else {
        out.push({ type: 'text', value: token });
      }
    } else if (token.startsWith('**')) {
      out.push({
        type: 'strong',
        children: parseMarkdownInline(token.slice(2, -2)),
      });
    } else if (token.startsWith('~~')) {
      out.push({
        type: 'del',
        children: parseMarkdownInline(token.slice(2, -2)),
      });
    } else if (token.startsWith('*')) {
      out.push({
        type: 'em',
        children: parseMarkdownInline(token.slice(1, -1)),
      });
    } else {
      out.push({ type: 'text', value: token });
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < source.length) {
    out.push(...safeInlineText(source.slice(lastIndex)));
  }
  return out;
}

function splitTableRow(line: string): string[] {
  let value = line.trim();
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|')) value = value.slice(0, -1);
  return value.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  if (!line.includes('|')) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function headingLevel(line: string): 1 | 2 | 3 | 4 | 5 | 6 | null {
  const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
  if (!match) return null;
  return match[1]!.length as 1 | 2 | 3 | 4 | 5 | 6;
}

const LIST_ITEM = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/;
const FENCE = /^\s*(```+|~~~+)\s*([^`\s]*)\s*$/;
const HR = /^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/;

/**
 * Small deterministic Markdown block parser tuned for assistant replies:
 * headings, paragraphs, fenced code, lists, quotes, tables and rules. It is
 * intentionally not a general CommonMark implementation and emits no HTML.
 */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1]!.startsWith('~') ? '~' : '`';
      const language = (fence[2] ?? '').trim();
      const body: string[] = [];
      i += 1;
      while (i < lines.length) {
        const current = lines[i] ?? '';
        if (current.trim().startsWith(marker.repeat(3))) {
          i += 1;
          break;
        }
        body.push(current);
        i += 1;
      }
      blocks.push({ type: 'code', language, value: body.join('\n') });
      continue;
    }

    const level = headingLevel(line);
    if (level) {
      blocks.push({
        type: 'heading',
        level,
        text: line.replace(/^#{1,6}\s+/, '').replace(/\s+#+\s*$/, ''),
      });
      i += 1;
      continue;
    }

    if (HR.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i] ?? '')) {
        quoteLines.push((lines[i] ?? '').replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', blocks: parseMarkdown(quoteLines.join('\n')) });
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const first = LIST_ITEM.exec(line);
      const start = ordered ? Number.parseInt(first?.[2] ?? '1', 10) : 1;
      const items: string[] = [];
      while (i < lines.length) {
        const current = lines[i] ?? '';
        const match = LIST_ITEM.exec(current);
        if (!match) break;
        let item = match[3] ?? '';
        i += 1;
        while (i < lines.length) {
          const continuation = lines[i] ?? '';
          if (!continuation.trim() || LIST_ITEM.test(continuation) || FENCE.test(continuation)) {
            break;
          }
          if (/^\s+/.test(continuation)) {
            item += `\n${continuation.trim()}`;
            i += 1;
          } else {
            break;
          }
        }
        items.push(item);
      }
      blocks.push({ type: 'list', ordered, start, items });
      continue;
    }

    if (line.includes('|') && isTableSeparator(lines[i + 1] ?? '')) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length) {
        const current = lines[i] ?? '';
        if (!current.trim() || !current.includes('|')) break;
        rows.push(splitTableRow(current));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    const paragraph: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const current = lines[i] ?? '';
      if (
        !current.trim() ||
        FENCE.test(current) ||
        headingLevel(current) ||
        HR.test(current) ||
        /^\s*>/.test(current) ||
        LIST_ITEM.test(current) ||
        (current.includes('|') && isTableSeparator(lines[i + 1] ?? ''))
      ) {
        break;
      }
      paragraph.push(current);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paragraph.join('\n') });
  }

  return blocks;
}
