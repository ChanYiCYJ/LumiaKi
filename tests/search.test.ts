import { describe, expect, it } from 'vitest';

import {
  buildSnippet,
  getSearchTerms,
  highlightSegments,
  likePattern,
  normalizeSearchQuery,
} from '@/lib/content/search';

describe('search helpers', () => {
  it('normalizes queries and deduplicates terms', () => {
    expect(normalizeSearchQuery('  Astro   Astro  ')).toBe('Astro Astro');
    expect(getSearchTerms('Astro astro RAG astro')).toEqual(['astro', 'rag']);
  });

  it('escapes SQL LIKE wildcards', () => {
    expect(likePattern('100%_done\\x')).toBe('%100\\%\\_done\\\\x%');
  });

  it('highlights query terms without losing surrounding text', () => {
    const segments = highlightSegments('Haklex 让 Astro 博客更安静。', ['astro', 'haklex']);
    expect(segments.map((segment) => segment.text).join('')).toBe('Haklex 让 Astro 博客更安静。');
    expect(segments.filter((segment) => segment.match).map((segment) => segment.text)).toEqual([
      'Haklex',
      'Astro',
    ]);
  });

  it('centers snippets near the first hit', () => {
    const snippet = buildSnippet(`${'前文'.repeat(120)} 关键词 ${'后文'.repeat(120)}`, ['关键词'], 80);
    expect(snippet).toContain('关键词');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
  });
});
