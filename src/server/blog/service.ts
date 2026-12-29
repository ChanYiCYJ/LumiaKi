import {
  buildToc,
  estimateReadingMinutes,
  extractPlainText,
  isEditorState,
} from '@/lib/content/lexical';
import { toPostSummary } from '@/lib/content/mapper';
import {
  buildSnippet,
  getSearchTerms,
  normalizeSearchQuery,
  readableMarkdown,
} from '@/lib/content/search';
import type {
  ArticleDetail,
  CategoryWithPosts,
  PostListResult,
  PostSummary,
  PublishedListQuery,
  SearchResult,
  SearchResults,
  TagWithPosts,
} from '@/lib/content/types';
import { getDb } from '@/server/db';

import {
  getAdjacentPosts,
  getFeaturedPosts as getFeaturedPostsFromRepository,
  getPublishedPostBySlug,
  getRelatedPosts,
  groupCategoryPosts,
  groupTagPosts,
  listAllPublishedSummaries,
  listCategoryCounts,
  listPublishedPosts,
  listPublishedPostsForCategories,
  listPublishedPostsForTags,
  listTagCounts,
  searchPublishedPosts,
} from './repository';

export class InvalidArticleContentError extends Error {
  constructor(slug: string) {
    super(`Article "${slug}" contains an unsupported or invalid Lexical document.`);
    this.name = 'InvalidArticleContentError';
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

export async function listPosts(query: PublishedListQuery): Promise<PostListResult> {
  return listPublishedPosts(getDb(), query, nowIso());
}

export async function getFeaturedPosts(limit = 1): Promise<PostSummary[]> {
  return getFeaturedPostsFromRepository(getDb(), limit, nowIso());
}

export async function getArticle(slug: string): Promise<ArticleDetail | null> {
  const row = await getPublishedPostBySlug(getDb(), slug, nowIso());
  if (!row) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(row.content_json);
  } catch {
    throw new InvalidArticleContentError(slug);
  }
  if (!isEditorState(parsed)) throw new InvalidArticleContentError(slug);

  const summary = toPostSummary(row);
  const plainText = extractPlainText(parsed);
  return {
    ...summary,
    readingMinutes: Math.max(summary.readingMinutes, estimateReadingMinutes(plainText)),
    content: parsed,
    toc: buildToc(parsed),
  };
}

export async function getArticleReadingData(post: PostSummary): Promise<{
  newer: PostSummary | null;
  older: PostSummary | null;
  related: PostSummary[];
}> {
  const db = getDb();
  const now = nowIso();
  const [adjacent, related] = await Promise.all([
    getAdjacentPosts(db, { id: post.id, publishedAt: post.publishedAt }, now),
    getRelatedPosts(db, post, 3, now),
  ]);

  if (related.length >= 3) return { ...adjacent, related };

  const seen = new Set([post.id, ...related.map((item) => item.id)]);
  const fallback = await listAllPublishedSummaries(db, 12, now);
  for (const candidate of fallback) {
    if (related.length >= 3) break;
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    related.push(candidate);
  }
  return { ...adjacent, related };
}

export async function getHomePageData(): Promise<{
  featured: PostSummary | null;
  latest: PostSummary[];
  categories: CategoryWithPosts[];
  tags: TagWithPosts[];
}> {
  const db = getDb();
  const now = nowIso();
  const [featuredRows, latestResult, categoryCounts, tagCounts] = await Promise.all([
    getFeaturedPostsFromRepository(db, 1, now),
    listPublishedPosts(db, { page: 1, pageSize: 7 }, now),
    listCategoryCounts(db, now),
    listTagCounts(db, now),
  ]);
  const featured = featuredRows[0] ?? latestResult.items[0] ?? null;
  const latest = latestResult.items.filter((item) => item.id !== featured?.id).slice(0, 6);

  return {
    featured,
    latest,
    categories: categoryCounts.map((category) => ({
      id: category.id,
      name: category.name,
      slug: category.slug,
      description: category.description,
      postCount: category.post_count,
      posts: [],
    })),
    tags: tagCounts.map((tag) => ({
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
      postCount: tag.post_count,
      posts: [],
    })),
  };
}

export async function getCategoriesWithPosts(): Promise<CategoryWithPosts[]> {
  const db = getDb();
  const now = nowIso();
  const [categories, rows] = await Promise.all([
    listCategoryCounts(db, now),
    listPublishedPostsForCategories(db, 4, now),
  ]);
  return groupCategoryPosts(categories, rows);
}

export async function getTagsWithPosts(): Promise<TagWithPosts[]> {
  const db = getDb();
  const now = nowIso();
  const [tags, rows] = await Promise.all([
    listTagCounts(db, now),
    listPublishedPostsForTags(db, 3, now),
  ]);
  return groupTagPosts(tags, rows);
}

export async function getArchivePosts(): Promise<PostSummary[]> {
  return listAllPublishedSummaries(getDb(), 1000, nowIso());
}

export async function getFeedPosts(limit = 30): Promise<PostSummary[]> {
  return listAllPublishedSummaries(getDb(), limit, nowIso());
}

function matchesAny(text: string, terms: string[]): boolean {
  const lower = text.toLocaleLowerCase();
  return terms.some((term) => lower.includes(term));
}

export async function searchPosts(rawQuery: string): Promise<SearchResults> {
  const query = normalizeSearchQuery(rawQuery);
  const terms = getSearchTerms(query);
  if (terms.length === 0) {
    return { query, terms, total: 0, items: [] };
  }

  const { total, rows } = await searchPublishedPosts(getDb(), { query, limit: 30 }, nowIso());

  const items: SearchResult[] = rows.map((row) => {
    const summary = toPostSummary(row);
    const categoryText = summary.category?.name ?? '';
    const tagText = summary.tags.map((tag) => tag.name).join(' ');
    const matchedIn: string[] = [];
    if (matchesAny(summary.title, terms)) matchedIn.push('标题');
    if (matchesAny(summary.summary, terms)) matchedIn.push('摘要');
    if (matchesAny(categoryText, terms)) matchedIn.push('分类');
    if (matchesAny(tagText, terms)) matchedIn.push('标签');
    const contentSnippet = readableMarkdown(row.content_snippet ?? '');
    if (matchesAny(contentSnippet, terms)) matchedIn.push('正文');
    if (matchedIn.length === 0) matchedIn.push('正文');

    const excerpt = matchesAny(summary.summary, terms)
      ? buildSnippet(summary.summary, terms)
      : buildSnippet(contentSnippet || summary.summary, terms);

    return { ...summary, excerpt, matchedIn };
  });

  return { query, terms, total, items };
}
