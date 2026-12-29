const MAX_TERMS = 6;
const MAX_TERM_LENGTH = 40;

export function normalizeSearchQuery(input: string | null | undefined): string {
  return (input ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, 100);
}

export function getSearchTerms(query: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of query.toLocaleLowerCase().split(/\s+/)) {
    const term = raw.slice(0, MAX_TERM_LENGTH);
    if (!term || seen.has(term)) continue;
    seen.add(term);
    terms.push(term);
    if (terms.length === MAX_TERMS) break;
  }
  return terms;
}

export function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

export function highlightSegments(text: string, terms: string[]): HighlightSegment[] {
  const usable = terms.filter(Boolean).sort((a, b) => b.length - a.length);
  if (usable.length === 0 || !text) return [{ text, match: false }];
  const matcher = new RegExp(`(${usable.map(escapeRegExp).join('|')})`, 'gi');
  return text
    .split(matcher)
    .filter((part) => part.length > 0)
    .map((part) => ({ text: part, match: usable.some((term) => term.toLocaleLowerCase() === part.toLocaleLowerCase()) }));
}

export function buildSnippet(text: string, terms: string[], length = 180): string {
  const compact = text.replaceAll(/\s+/g, ' ').trim();
  if (!compact) return '';
  const lower = compact.toLocaleLowerCase();
  let firstIndex = -1;
  for (const term of terms) {
    const index = lower.indexOf(term.toLocaleLowerCase());
    if (index >= 0 && (firstIndex < 0 || index < firstIndex)) firstIndex = index;
  }
  if (compact.length <= length) return compact;
  const radius = Math.floor((length - 30) / 2);
  let start = Math.max(0, (firstIndex < 0 ? 0 : firstIndex) - radius);
  start = start > 0 ? start + 1 : 0;
  const end = Math.min(compact.length, start + length);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < compact.length ? '…' : '';
  return `${prefix}${compact.slice(start, end).trim()}${suffix}`;
}

export function plainSnippet(text: string, terms: string[], length = 180): string {
  return buildSnippet(text, terms, length);
}

export function readableMarkdown(markdown: string): string {
  return markdown
    .replaceAll(/```[\w-]*\n?/g, ' ')
    .replaceAll(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replaceAll(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replaceAll(/<[^>]+>/g, ' ')
    .replaceAll(/^:::+\s*[\w-]*.*$/gm, ' ')
    .replaceAll(/^\s*\|?[\s:|-]+\|?\s*$/gm, ' ')
    .replaceAll(/^[\s>#*+-]+/gm, ' ')
    .replaceAll(/\|/g, ' ')
    .replaceAll(/[`*_~]/g, '')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

export function likePattern(term: string): string {
  return `%${term.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
}
