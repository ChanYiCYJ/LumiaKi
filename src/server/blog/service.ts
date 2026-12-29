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
import { buildTagGraph, type TagGraph } from '@/lib/tags/graph';
import { getDb } from '@/server/db';
import { DEFAULT_LOCALE, type Locale } from '@/i18n/config';
import { getT } from '@/i18n';

import {
  getAdjacentPosts,
  getFeaturedPosts as getFeaturedPostsFromRepository,
  getPublishedPostBySlug,
  getPublishedTranslationsForPost,
  getRelatedPosts,
  groupCategoryPosts,
  groupTagPosts,
  listAllPublishedSummaries,
  listCategoryCounts,
  listPublishedPosts,
  listPublishedPostsForCategories,
  listPublishedPostsForTags,
  listPublishedPostTagPairs,
  listTagCounts,
  searchPublishedPosts,
} from './repository';
import {
  articleDetailFromRow,
  resolvePublishedArticle,
  type ResolvedArticle,
} from './public-detail';

export { InvalidArticleContentError, type ResolvedArticle } from './public-detail';

function nowIso(): string {
  return new Date().toISOString();
}

export async function listPosts(query: PublishedListQuery): Promise<PostListResult> {
  return listPublishedPosts(getDb(), query, nowIso());
}

export async function getTimelinePosts(locale: Locale = DEFAULT_LOCALE): Promise<PostSummary[]> {
  return listAllPublishedSummaries(getDb(), 1000, nowIso(), locale);
}

export async function getFeaturedPosts(
  limit = 1,
  locale: Locale = DEFAULT_LOCALE,
): Promise<PostSummary[]> {
  return getFeaturedPostsFromRepository(getDb(), limit, nowIso(), locale);
}

export async function getArticle(
  slug: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<ArticleDetail | null> {
  const row = await getPublishedPostBySlug(getDb(), slug, nowIso(), locale);
  if (!row) return null;
  return articleDetailFromRow(row, slug);
}

export async function resolveArticle(
  slug: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<ResolvedArticle | null> {
  return resolvePublishedArticle(getDb(), slug, locale, nowIso());
}

export async function getArticleReadingData(
  post: PostSummary,
  locale: Locale = DEFAULT_LOCALE,
): Promise<{
  newer: PostSummary | null;
  older: PostSummary | null;
  related: PostSummary[];
}> {
  const db = getDb();
  const now = nowIso();
  const [adjacent, related] = await Promise.all([
    getAdjacentPosts(db, { id: post.id, publishedAt: post.publishedAt }, now, locale),
    getRelatedPosts(db, post, 3, now, locale),
  ]);

  if (related.length >= 3) return { ...adjacent, related };

  const seen = new Set([post.id, ...related.map((item) => item.id)]);
  const fallback = await listAllPublishedSummaries(db, 12, now, locale);
  for (const candidate of fallback) {
    if (related.length >= 3) break;
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    related.push(candidate);
  }
  return { ...adjacent, related };
}

export async function getHomePageData(locale: Locale = DEFAULT_LOCALE): Promise<{
  featured: PostSummary | null;
  latest: PostSummary[];
  categories: CategoryWithPosts[];
  tags: TagWithPosts[];
}> {
  const db = getDb();
  const now = nowIso();
  const [featuredRows, latestResult, categoryCounts, tagCounts] = await Promise.all([
    getFeaturedPostsFromRepository(db, 1, now, locale),
    listPublishedPosts(db, { page: 1, pageSize: 7, locale }, now),
    listCategoryCounts(db, now, locale),
    listTagCounts(db, now, locale),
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

export async function getCategoriesWithPosts(
  locale: Locale = DEFAULT_LOCALE,
): Promise<CategoryWithPosts[]> {
  const db = getDb();
  const now = nowIso();
  const [categories, rows] = await Promise.all([
    listCategoryCounts(db, now, locale),
    listPublishedPostsForCategories(db, 4, now, locale),
  ]);
  return groupCategoryPosts(categories, rows);
}

export async function getTagsWithPosts(
  locale: Locale = DEFAULT_LOCALE,
): Promise<TagWithPosts[]> {
  const db = getDb();
  const now = nowIso();
  const [tags, rows] = await Promise.all([
    listTagCounts(db, now, locale),
    listPublishedPostsForTags(db, 3, now, locale),
  ]);
  return groupTagPosts(tags, rows);
}

export interface TagGraphPageData extends TagGraph {
  tags: TagWithPosts[];
  selectedSlug: string | null;
}

export async function getTagGraph(
  requestedSlug?: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<TagGraphPageData> {
  const db = getDb();
  const now = nowIso();
  const [tagCounts, rows, pairs] = await Promise.all([
    listTagCounts(db, now, locale),
    listPublishedPostsForTags(db, 3, now, locale),
    listPublishedPostTagPairs(db, now, locale),
  ]);
  const tags = groupTagPosts(tagCounts, rows);
  const selected =
    tags.find((tag) => tag.slug === requestedSlug) ?? tags[0] ?? null;
  const graph = buildTagGraph(
    tags,
    pairs.map((pair) => ({ postId: pair.post_id, tagId: pair.tag_id })),
    { focusSlug: selected?.slug ?? null },
  );
  return {
    ...graph,
    tags,
    selectedSlug: selected?.slug ?? null,
  };
}

export async function getArchivePosts(locale: Locale = DEFAULT_LOCALE): Promise<PostSummary[]> {
  return listAllPublishedSummaries(getDb(), 1000, nowIso(), locale);
}

export async function getFeedPosts(
  limit = 30,
  locale: Locale = DEFAULT_LOCALE,
): Promise<PostSummary[]> {
  return listAllPublishedSummaries(getDb(), limit, nowIso(), locale);
}

export async function getPostTranslations(
  postId: string,
): Promise<Array<{ locale: Locale; slug: string; updatedAt: string }>> {
  return getPublishedTranslationsForPost(getDb(), postId, nowIso());
}

function matchesAny(text: string, terms: string[]): boolean {
  const lower = text.toLocaleLowerCase();
  return terms.some((term) => lower.includes(term));
}

export async function searchPosts(
  rawQuery: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<SearchResults> {
  const query = normalizeSearchQuery(rawQuery);
  const terms = getSearchTerms(query);
  if (terms.length === 0) {
    return { query, terms, total: 0, items: [] };
  }

  const { total, rows } = await searchPublishedPosts(
    getDb(),
    { query, limit: 30 },
    nowIso(),
    locale,
  );
  const t = getT(locale);

  const items: SearchResult[] = rows.map((row) => {
    const summary = toPostSummary(row);
    const categoryText = summary.category?.name ?? '';
    const tagText = summary.tags.map((tag) => tag.name).join(' ');
    const matchedIn: string[] = [];
    if (matchesAny(summary.title, terms)) matchedIn.push(t('match.title'));
    if (matchesAny(summary.summary, terms)) matchedIn.push(t('match.excerpt'));
    if (matchesAny(categoryText, terms)) matchedIn.push(t('match.category'));
    if (matchesAny(tagText, terms)) matchedIn.push(t('match.tag'));
    const contentSnippet = readableMarkdown(row.content_snippet ?? '');
    if (matchesAny(contentSnippet, terms)) matchedIn.push(t('match.content'));
    if (matchedIn.length === 0) matchedIn.push(t('match.content'));

    const excerpt = matchesAny(summary.summary, terms)
      ? buildSnippet(summary.summary, terms)
      : buildSnippet(contentSnippet || summary.summary, terms);

    return { ...summary, excerpt, matchedIn };
  });

  return { query, terms, total, items };
}
