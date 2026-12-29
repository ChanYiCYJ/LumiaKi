import { getSearchTerms, likePattern } from '@/lib/content/search';
import { toPostSummary, type MappedPostRow } from '@/lib/content/mapper';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/config';
import type {
  PostListResult,
  PostSummary,
  PublishedListQuery,
} from '@/lib/content/types';

/**
 * Public read model for the Lumiaki content schema.
 *
 * The public site never reads `posts.current_revision_id`: display data comes
 * from the revision explicitly referenced by `posts.published_revision_id`.
 * A post is readable only when the post is published, it has a published
 * revision, and its publication time has arrived.
 */
const PUBLIC_FROM = `
  FROM effective_posts p
  JOIN post_revisions pr
    ON pr.id = p.published_revision_id
   AND pr.post_id = p.id
  LEFT JOIN users u ON u.id = p.author_id
  LEFT JOIN categories c ON c.id = p.category_id
  LEFT JOIN category_translations ct ON ct.category_id = c.id AND ct.locale = p.requested_locale
`;

/** Direct published rows (not group-collapsed), used by detail lookups. */
const DIRECT_PUBLIC_FROM = `
  FROM posts p
  JOIN post_revisions pr
    ON pr.id = p.published_revision_id
   AND pr.post_id = p.id
  LEFT JOIN users u ON u.id = p.author_id
  LEFT JOIN categories c ON c.id = p.category_id
  LEFT JOIN category_translations ct ON ct.category_id = c.id AND ct.locale = p.locale
  LEFT JOIN posts origin ON origin.id = COALESCE(p.translation_group_id, p.id)
`;

const SUMMARY_COLUMNS = `
  p.id,
  p.slug,
  p.category_id,
  p.published_at,
  pr.created_at AS updated_at,
  pr.title,
  COALESCE(CAST(json_extract(pr.metadata_json, '$.excerpt') AS TEXT), '') AS summary,
  CAST(json_extract(pr.metadata_json, '$.coverImage') AS TEXT) AS cover_image,
  CAST(json_extract(pr.metadata_json, '$.coverAlt') AS TEXT) AS cover_alt,
  COALESCE(u.name, 'Lumia') AS author_name,
  COALESCE(json_extract(pr.metadata_json, '$.featured'), 0) AS featured,
  CAST(
    COALESCE(
      json_extract(pr.metadata_json, '$.readingMinutes'),
      json_extract(pr.metadata_json, '$.readingTime'),
      MAX(1, (length(COALESCE(pr.markdown, '')) + 499) / 500)
    ) AS INTEGER
  ) AS reading_minutes,
  COALESCE(NULLIF(ct.name, ''), c.name) AS category_name,
  c.slug AS category_slug,
  COALESCE(
    (
      SELECT json_group_array(
        json_object('id', t.id, 'name', COALESCE(NULLIF(tt.name, ''), t.name), 'slug', t.slug)
      )
      FROM post_tags pt
      JOIN tags t ON t.id = pt.tag_id
      LEFT JOIN tag_translations tt ON tt.tag_id = t.id AND tt.locale = p.requested_locale
      WHERE pt.post_id = p.id
    ),
    '[]'
  ) AS tags_json,
  CAST(json_extract(pr.metadata_json, '$.aiTranslation') AS TEXT) AS ai_translation_json
`;

/** Summary columns for direct (not group-collapsed) rows, whose locale is p.locale. */
const DIRECT_SUMMARY_COLUMNS = SUMMARY_COLUMNS.replaceAll('p.requested_locale', 'p.locale');

export interface PublishedPostRow extends MappedPostRow {
  content_json: string;
  locale: string;
  translation_group_id: string;
  ai_translation_json: string | null;
  comments_enabled?: number | boolean | null;
}

export interface SearchRow extends MappedPostRow {
  content_snippet: string | null;
}

export interface CategoryCountRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  post_count: number;
}

export interface TagCountRow {
  id: string;
  slug: string;
  name: string;
  post_count: number;
}

export interface PostTagPairRow {
  post_id: string;
  tag_id: string;
}

export function publicCondition(
  _now: string,
  _locale: Locale = DEFAULT_LOCALE,
): { sql: string; params: string[] } {
  return {
    sql: 'p.effective_rank = 1',
    params: [],
  };
}

/**
 * Builds the ordered public read model. Every translation group contributes
 * exactly one published row: the requested locale when available, otherwise
 * the original post (the row whose id owns the group), then the default
 * locale, then any published translation. Draft and scheduled rows never enter
 * the CTE. AI translations whose recorded source revision no longer matches
 * the origin's published revision are excluded so the public site falls back
 * to the original until the refreshed translation is published.
 */
function effectivePostsSource(
  now: string,
  locale: Locale,
): { cte: string; params: string[] } {
  return {
    cte: `WITH effective_posts AS (
      SELECT p.*, ? AS requested_locale,
        ROW_NUMBER() OVER (
          PARTITION BY COALESCE(p.translation_group_id, p.id)
          ORDER BY
            CASE WHEN p.locale = ? THEN 0
                 WHEN p.id = COALESCE(p.translation_group_id, p.id) THEN 1
                 WHEN p.locale = ? THEN 2
                 ELSE 3 END,
            p.published_at DESC,
            p.id DESC
        ) AS effective_rank
      FROM posts p
      JOIN post_revisions pr
        ON pr.id = p.published_revision_id
       AND pr.post_id = p.id
      LEFT JOIN posts origin ON origin.id = COALESCE(p.translation_group_id, p.id)
      WHERE p.status = 'published'
        AND p.published_revision_id IS NOT NULL
        AND p.published_at IS NOT NULL
        AND p.published_at <= ?
        AND pr.status = 'published'
        AND (
          json_extract(pr.metadata_json, '$.aiTranslation.sourceRevisionId') IS NULL
          OR origin.published_revision_id IS NULL
          OR origin.status <> 'published'
          OR json_extract(pr.metadata_json, '$.aiTranslation.sourceRevisionId') = origin.published_revision_id
        )
    )`,
    params: [locale, locale, DEFAULT_LOCALE, now],
  };
}

/** Freshness predicate for direct (non-CTE) published translation lookups. */
const FRESH_AI_TRANSLATION = `(
  json_extract(pr.metadata_json, '$.aiTranslation.sourceRevisionId') IS NULL
  OR origin.published_revision_id IS NULL
  OR origin.status <> 'published'
  OR json_extract(pr.metadata_json, '$.aiTranslation.sourceRevisionId') = origin.published_revision_id
)`;


function appendSearchConditions(
  terms: string[],
  conditions: string[],
  params: string[],
): void {
  for (const term of terms) {
    const pattern = likePattern(term.toLocaleLowerCase());
    conditions.push(`(
      lower(pr.title) LIKE ? ESCAPE '\\'
      OR lower(COALESCE(CAST(json_extract(pr.metadata_json, '$.excerpt') AS TEXT), '')) LIKE ? ESCAPE '\\'
      OR lower(COALESCE(pr.markdown, '')) LIKE ? ESCAPE '\\'
      OR lower(COALESCE(NULLIF(ct.name, ''), c.name, '')) LIKE ? ESCAPE '\\'
      OR EXISTS (
        SELECT 1
        FROM post_tags spt
        JOIN tags st ON st.id = spt.tag_id
        LEFT JOIN tag_translations stt ON stt.tag_id = st.id AND stt.locale = p.requested_locale
        WHERE spt.post_id = p.id
          AND lower(COALESCE(NULLIF(stt.name, ''), st.name)) LIKE ? ESCAPE '\\'
      )
    )`);
    params.push(pattern, pattern, pattern, pattern, pattern);
  }
}

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

interface ListFilter {
  where: string;
  params: string[];
}

function buildListFilter(options: PublishedListQuery, now: string): ListFilter {
  const conditions: string[] = [];
  const params: string[] = [];
  const publicFilter = publicCondition(now, options.locale ?? DEFAULT_LOCALE);
  conditions.push(publicFilter.sql);
  params.push(...publicFilter.params);

  if (options.categorySlug) {
    conditions.push('c.slug = ?');
    params.push(options.categorySlug);
  }
  if (options.tagSlug) {
    conditions.push(`EXISTS (
      SELECT 1
      FROM post_tags fpt
      JOIN tags ft ON ft.id = fpt.tag_id
      WHERE fpt.post_id = p.id AND ft.slug = ?
    )`);
    params.push(options.tagSlug);
  }
  const terms = getSearchTerms(options.query ?? '');
  if (terms.length > 0) appendSearchConditions(terms, conditions, params);

  return { where: conditions.join(' AND '), params };
}

export async function listPublishedPosts(
  db: D1Database,
  options: PublishedListQuery,
  now: string,
): Promise<PostListResult> {
  const page = clampInteger(options.page, 1, 1, 100_000);
  const pageSize = clampInteger(options.pageSize, 9, 1, 50);
  const filter = buildListFilter(options, now);
  const source = effectivePostsSource(now, options.locale ?? DEFAULT_LOCALE);

  const countRow = await db
    .prepare(`${source.cte} SELECT COUNT(*) AS total ${PUBLIC_FROM} WHERE ${filter.where}`)
    .bind(...source.params, ...filter.params)
    .first<{ total: number }>();
  const total = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * pageSize;
  const direction: 'ASC' | 'DESC' = options.sort === 'oldest' ? 'ASC' : 'DESC';

  const rows = await db
    .prepare(
      `${source.cte} SELECT ${SUMMARY_COLUMNS} ${PUBLIC_FROM}
       WHERE ${filter.where}
       ORDER BY p.published_at ${direction}, p.id ${direction}
       LIMIT ? OFFSET ?`,
    )
    .bind(...source.params, ...filter.params, pageSize, offset)
    .all<MappedPostRow>();

  return {
    items: rows.results.map(toPostSummary),
    total,
    page: safePage,
    pageSize,
    totalPages,
  };
}

export async function getFeaturedPosts(
  db: D1Database,
  limit: number,
  now: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<PostSummary[]> {
  const publicFilter = publicCondition(now, locale);
  const source = effectivePostsSource(now, locale);
  const rows = await db
    .prepare(
      `${source.cte} SELECT ${SUMMARY_COLUMNS} ${PUBLIC_FROM}
       WHERE ${publicFilter.sql}
         AND COALESCE(json_extract(pr.metadata_json, '$.featured'), 0) = 1
       ORDER BY p.published_at DESC, p.id DESC
       LIMIT ?`,
    )
    .bind(...source.params, clampInteger(limit, 1, 1, 12))
    .all<MappedPostRow>();
  return rows.results.map(toPostSummary);
}

const DIRECT_DETAIL_COLUMNS = `
  ${DIRECT_SUMMARY_COLUMNS},
  p.locale,
  COALESCE(p.translation_group_id, p.id) AS translation_group_id,
  pr.lexical_state_json AS content_json,
  CASE WHEN json_extract(pr.metadata_json, '$.commentsEnabled') = 0 THEN 0 ELSE 1 END AS comments_enabled
`;

const PUBLISHED_VISIBILITY = `
  p.status = 'published'
  AND p.published_revision_id IS NOT NULL
  AND p.published_at IS NOT NULL
  AND p.published_at <= ?
  AND pr.status = 'published'
`;

export async function getPublishedPostBySlug(
  db: D1Database,
  slug: string,
  now: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<PublishedPostRow | null> {
  return db
    .prepare(
      `SELECT ${DIRECT_DETAIL_COLUMNS} ${DIRECT_PUBLIC_FROM}
       WHERE ${PUBLISHED_VISIBILITY} AND p.locale = ? AND p.slug = ?
         AND ${FRESH_AI_TRANSLATION}
       LIMIT 1`,
    )
    .bind(now, locale, slug)
    .first<PublishedPostRow>();
}

/**
 * Finds a published post by slug without restricting to one locale. Used only
 * for public detail fallback routing: prefer the original row (so a stale or
 * missing translation resolves back to the same source), then the requested
 * locale, then the default locale, then any other published match. Stale AI
 * rows are returned for routing only; the detail resolver never renders them
 * as content. Drafts and scheduled posts remain invisible.
 */
export async function getPublishedPostBySlugAnyLocale(
  db: D1Database,
  slug: string,
  now: string,
  preferredLocale: Locale = DEFAULT_LOCALE,
): Promise<PublishedPostRow | null> {
  return db
    .prepare(
      `SELECT ${DIRECT_DETAIL_COLUMNS} ${DIRECT_PUBLIC_FROM}
       WHERE ${PUBLISHED_VISIBILITY} AND p.slug = ?
       ORDER BY CASE WHEN p.id = COALESCE(p.translation_group_id, p.id) THEN 0
                     WHEN p.locale = ? THEN 1 WHEN p.locale = ? THEN 2 ELSE 3 END,
                p.published_at DESC, p.id DESC
       LIMIT 1`,
    )
    .bind(now, slug, preferredLocale, DEFAULT_LOCALE)
    .first<PublishedPostRow>();
}

/** Looks up a published translation inside one translation group. */
export async function getPublishedPostByGroupAndLocale(
  db: D1Database,
  translationGroupId: string,
  locale: Locale,
  now: string,
): Promise<PublishedPostRow | null> {
  return db
    .prepare(
      `SELECT ${DIRECT_DETAIL_COLUMNS} ${DIRECT_PUBLIC_FROM}
       WHERE COALESCE(p.translation_group_id, p.id) = ?
         AND p.locale = ?
         AND ${PUBLISHED_VISIBILITY}
         AND ${FRESH_AI_TRANSLATION}
       LIMIT 1`,
    )
    .bind(translationGroupId, locale, now)
    .first<PublishedPostRow>();
}

/** Looks up one published post by id (used to prefer the original on fallback). */
export async function getPublishedPostById(
  db: D1Database,
  id: string,
  now: string,
): Promise<PublishedPostRow | null> {
  return db
    .prepare(
      `SELECT ${DIRECT_DETAIL_COLUMNS} ${DIRECT_PUBLIC_FROM}
       WHERE ${PUBLISHED_VISIBILITY} AND p.id = ?
       LIMIT 1`,
    )
    .bind(now, id)
    .first<PublishedPostRow>();
}

export async function getAdjacentPosts(
  db: D1Database,
  cursor: { id: string; publishedAt: string },
  now: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<{ newer: PostSummary | null; older: PostSummary | null }> {
  const publicFilter = publicCondition(now, locale);
  const source = effectivePostsSource(now, locale);
  const [newerRow, olderRow] = await Promise.all([
    db
      .prepare(
        `${source.cte} SELECT ${SUMMARY_COLUMNS} ${PUBLIC_FROM}
         WHERE ${publicFilter.sql}
           AND (p.published_at > ? OR (p.published_at = ? AND p.id > ?))
         ORDER BY p.published_at ASC, p.id ASC
         LIMIT 1`,
      )
      .bind(...source.params, cursor.publishedAt, cursor.publishedAt, cursor.id)
      .first<MappedPostRow>(),
    db
      .prepare(
        `${source.cte} SELECT ${SUMMARY_COLUMNS} ${PUBLIC_FROM}
         WHERE ${publicFilter.sql}
           AND (p.published_at < ? OR (p.published_at = ? AND p.id < ?))
         ORDER BY p.published_at DESC, p.id DESC
         LIMIT 1`,
      )
      .bind(...source.params, cursor.publishedAt, cursor.publishedAt, cursor.id)
      .first<MappedPostRow>(),
  ]);

  return {
    newer: newerRow ? toPostSummary(newerRow) : null,
    older: olderRow ? toPostSummary(olderRow) : null,
  };
}

export async function getRelatedPosts(
  db: D1Database,
  post: PostSummary,
  limit: number,
  now: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<PostSummary[]> {
  const publicFilter = publicCondition(now, locale);
  const source = effectivePostsSource(now, locale);
  const conditions: string[] = [publicFilter.sql, 'p.id <> ?'];
  const matchConditions: string[] = [];
  const baseParams: string[] = [post.id];
  const matchParams: string[] = [];

  if (post.category) {
    matchConditions.push('p.category_id = ?');
    matchParams.push(post.category.id);
  }
  if (post.tags.length > 0) {
    const placeholders = post.tags.map(() => '?').join(', ');
    matchConditions.push(`EXISTS (
      SELECT 1
      FROM post_tags mpt
      WHERE mpt.post_id = p.id AND mpt.tag_id IN (${placeholders})
    )`);
    matchParams.push(...post.tags.map((tag) => tag.id));
  }

  let orderBy = 'p.published_at DESC, p.id DESC';
  const orderParams: string[] = [];
  if (matchConditions.length > 0) {
    conditions.push(`(${matchConditions.join(' OR ')})`);
    const scoreParts: string[] = [];
    if (post.category) {
      scoreParts.push('(CASE WHEN p.category_id = ? THEN 2 ELSE 0 END)');
      orderParams.push(post.category.id);
    }
    if (post.tags.length > 0) {
      const placeholders = post.tags.map(() => '?').join(', ');
      scoreParts.push(`(
        SELECT COUNT(*)
        FROM post_tags rpt
        WHERE rpt.post_id = p.id AND rpt.tag_id IN (${placeholders})
      )`);
      orderParams.push(...post.tags.map((tag) => tag.id));
    }
    if (scoreParts.length > 0) orderBy = `(${scoreParts.join(' + ')}) DESC, ${orderBy}`;
  }

  const rows = await db
    .prepare(
      `${source.cte} SELECT ${SUMMARY_COLUMNS} ${PUBLIC_FROM}
       WHERE ${conditions.join(' AND ')}
       ORDER BY ${orderBy}
       LIMIT ?`,
    )
    .bind(
      ...source.params,
      ...baseParams,
      ...matchParams,
      ...orderParams,
      clampInteger(limit, 3, 1, 12),
    )
    .all<MappedPostRow>();

  return rows.results.map(toPostSummary);
}

export async function listAllPublishedSummaries(
  db: D1Database,
  limit: number,
  now: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<PostSummary[]> {
  const publicFilter = publicCondition(now, locale);
  const source = effectivePostsSource(now, locale);
  const rows = await db
    .prepare(
      `${source.cte} SELECT ${SUMMARY_COLUMNS} ${PUBLIC_FROM}
       WHERE ${publicFilter.sql}
       ORDER BY p.published_at DESC, p.id DESC
       LIMIT ?`,
    )
    .bind(...source.params, clampInteger(limit, 100, 1, 2000))
    .all<MappedPostRow>();
  return rows.results.map(toPostSummary);
}

export async function listPublishedPostsForCategories(
  db: D1Database,
  perCategory: number,
  now: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<MappedPostRow[]> {
  const publicFilter = publicCondition(now, locale);
  const source = effectivePostsSource(now, locale);
  const result = await db
    .prepare(
      `${source.cte} SELECT * FROM (
         SELECT ${SUMMARY_COLUMNS},
           ROW_NUMBER() OVER (
             PARTITION BY p.category_id
             ORDER BY p.published_at DESC, p.id DESC
           ) AS rn
         ${PUBLIC_FROM}
         WHERE ${publicFilter.sql} AND p.category_id IS NOT NULL
       ) ranked
       WHERE rn <= ?
       ORDER BY category_name COLLATE NOCASE, published_at DESC, id DESC`,
    )
    .bind(...source.params, clampInteger(perCategory, 4, 1, 12))
    .all<MappedPostRow>();
  return result.results;
}

export async function listPublishedPostTagPairs(
  db: D1Database,
  now: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<PostTagPairRow[]> {
  const publicFilter = publicCondition(now, locale);
  const source = effectivePostsSource(now, locale);
  const result = await db
    .prepare(
      `${source.cte} SELECT DISTINCT pt.post_id, pt.tag_id
       FROM post_tags pt
       JOIN effective_posts p ON p.id = pt.post_id
       JOIN post_revisions pr
         ON pr.id = p.published_revision_id
        AND pr.post_id = p.id
       WHERE ${publicFilter.sql}
       ORDER BY pt.post_id, pt.tag_id`,
    )
    .bind(...source.params)
    .all<PostTagPairRow>();
  return result.results;
}

export async function listPublishedPostsForTags(
  db: D1Database,
  perTag: number,
  now: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<Array<MappedPostRow & { filter_tag_id: string }>> {
  const publicFilter = publicCondition(now, locale);
  const source = effectivePostsSource(now, locale);
  const result = await db
    .prepare(
      `${source.cte} SELECT * FROM (
         SELECT ${SUMMARY_COLUMNS},
           t.id AS filter_tag_id,
           ROW_NUMBER() OVER (
             PARTITION BY t.id
             ORDER BY p.published_at DESC, p.id DESC
           ) AS rn
         FROM post_tags pt
         JOIN tags t ON t.id = pt.tag_id
         JOIN effective_posts p ON p.id = pt.post_id
         JOIN post_revisions pr
           ON pr.id = p.published_revision_id
          AND pr.post_id = p.id
         LEFT JOIN users u ON u.id = p.author_id
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN category_translations ct ON ct.category_id = c.id AND ct.locale = p.requested_locale
         WHERE ${publicFilter.sql}
       ) ranked
       WHERE rn <= ?
       ORDER BY filter_tag_id, published_at DESC, id DESC`,
    )
    .bind(...source.params, clampInteger(perTag, 3, 1, 12))
    .all<MappedPostRow & { filter_tag_id: string }>();
  return result.results;
}

export async function searchPublishedPosts(
  db: D1Database,
  options: { query: string; limit?: number; offset?: number },
  now: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<{ total: number; rows: SearchRow[] }> {
  const terms = getSearchTerms(options.query);
  if (terms.length === 0) return { total: 0, rows: [] };

  const conditions: string[] = [];
  const params: string[] = [];
  const publicFilter = publicCondition(now, locale);
  const source = effectivePostsSource(now, locale);
  conditions.push(publicFilter.sql);
  params.push(...publicFilter.params);
  appendSearchConditions(terms, conditions, params);
  const where = conditions.join(' AND ');

  const totalRow = await db
    .prepare(`${source.cte} SELECT COUNT(*) AS total ${PUBLIC_FROM} WHERE ${where}`)
    .bind(...source.params, ...params)
    .first<{ total: number }>();

  const firstTermLower = terms[0]!.toLocaleLowerCase();
  const titlePattern = likePattern(firstTermLower);
  const summaryPattern = likePattern(firstTermLower);
  const limit = clampInteger(options.limit, 12, 1, 50);
  const offset = clampInteger(options.offset, 0, 0, 5000);

  const rows = await db
    .prepare(
      `${source.cte} SELECT ${SUMMARY_COLUMNS},
         substr(
           COALESCE(pr.markdown, ''),
           max(instr(lower(COALESCE(pr.markdown, '')), ?) - 80, 1),
           360
         ) AS content_snippet
       ${PUBLIC_FROM}
       WHERE ${where}
       ORDER BY
         CASE
           WHEN lower(pr.title) LIKE ? ESCAPE '\\' THEN 0
           WHEN lower(COALESCE(CAST(json_extract(pr.metadata_json, '$.excerpt') AS TEXT), '')) LIKE ? ESCAPE '\\' THEN 1
           ELSE 2
         END,
         p.published_at DESC,
         p.id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(
      ...source.params,
      firstTermLower,
      ...params,
      titlePattern,
      summaryPattern,
      limit,
      offset,
    )
    .all<SearchRow>();

  return { total: Number(totalRow?.total ?? 0), rows: rows.results };
}

export async function listCategoryCounts(
  db: D1Database,
  now: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<CategoryCountRow[]> {
  const publicFilter = publicCondition(now, locale);
  const source = effectivePostsSource(now, locale);
  const result = await db
    .prepare(
      `${source.cte} SELECT c.id, c.slug,
         COALESCE(NULLIF(ct.name, ''), c.name) AS name,
         COALESCE(NULLIF(ct.description, ''), c.description, '') AS description,
         COUNT(DISTINCT p.id) AS post_count
       ${PUBLIC_FROM}
       WHERE ${publicFilter.sql} AND p.category_id IS NOT NULL
       GROUP BY c.id, c.slug, COALESCE(NULLIF(ct.name, ''), c.name),
         COALESCE(NULLIF(ct.description, ''), c.description, '')
       HAVING COUNT(DISTINCT p.id) > 0
       ORDER BY name COLLATE NOCASE`,
    )
    .bind(...source.params)
    .all<CategoryCountRow>();
  return result.results.map((row) => ({ ...row, post_count: Number(row.post_count) }));
}

export async function listTagCounts(
  db: D1Database,
  now: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<TagCountRow[]> {
  const publicFilter = publicCondition(now, locale);
  const source = effectivePostsSource(now, locale);
  const result = await db
    .prepare(
      `${source.cte} SELECT t.id, t.slug,
         COALESCE(NULLIF(tt.name, ''), t.name) AS name,
         COUNT(DISTINCT p.id) AS post_count
       FROM tags t
       JOIN post_tags pt ON pt.tag_id = t.id
       JOIN effective_posts p ON p.id = pt.post_id
       JOIN post_revisions pr
         ON pr.id = p.published_revision_id
        AND pr.post_id = p.id
       LEFT JOIN tag_translations tt ON tt.tag_id = t.id AND tt.locale = p.requested_locale
       WHERE ${publicFilter.sql}
       GROUP BY t.id, t.slug, COALESCE(NULLIF(tt.name, ''), t.name)
       HAVING COUNT(DISTINCT p.id) > 0
       ORDER BY post_count DESC, name COLLATE NOCASE`,
    )
    .bind(...source.params)
    .all<TagCountRow>();
  return result.results.map((row) => ({ ...row, post_count: Number(row.post_count) }));
}

export interface PublishedTranslationRow {
  translation_group_id: string;
  locale: Locale;
  slug: string;
  updated_at: string;
  /** True for the group's original row (the source-language content). */
  is_original: boolean;
}

/** Published post rows across all locales, used for sitemap and alternates. */
export async function listPublishedTranslationRows(
  db: D1Database,
  now: string,
): Promise<PublishedTranslationRow[]> {
  const result = await db
    .prepare(
      `SELECT COALESCE(p.translation_group_id, p.id) AS translation_group_id, p.locale, p.slug,
              COALESCE(p.updated_at, p.published_at) AS updated_at,
              CASE WHEN p.id = COALESCE(p.translation_group_id, p.id) THEN 1 ELSE 0 END AS is_original
       FROM posts p
       JOIN post_revisions pr
         ON pr.id = p.published_revision_id
        AND pr.post_id = p.id
       LEFT JOIN posts origin ON origin.id = COALESCE(p.translation_group_id, p.id)
       WHERE p.status = 'published'
         AND p.published_revision_id IS NOT NULL
         AND p.published_at IS NOT NULL
         AND p.published_at <= ?
         AND pr.status = 'published'
         AND ${FRESH_AI_TRANSLATION}
       ORDER BY translation_group_id, p.locale`,
    )
    .bind(now)
    .all<{
      translation_group_id: string;
      locale: string;
      slug: string;
      updated_at: string;
      is_original: number;
    }>();
  return (result.results ?? []).map((row) => ({
    translation_group_id: row.translation_group_id,
    locale: isLocale(row.locale) ? row.locale : DEFAULT_LOCALE,
    slug: row.slug,
    updated_at: row.updated_at,
    is_original: Number(row.is_original) === 1,
  }));
}

export async function getPublishedTranslationsForPost(
  db: D1Database,
  postId: string,
  now: string,
): Promise<Array<{ locale: Locale; slug: string; updatedAt: string }>> {
  const result = await db
    .prepare(
      `SELECT p.locale, p.slug, COALESCE(p.updated_at, p.published_at) AS updated_at
       FROM posts p
       JOIN post_revisions pr
         ON pr.id = p.published_revision_id
        AND pr.post_id = p.id
       LEFT JOIN posts origin ON origin.id = COALESCE(p.translation_group_id, p.id)
       WHERE COALESCE(p.translation_group_id, p.id) = (
           SELECT COALESCE(translation_group_id, id) FROM posts WHERE id = ? LIMIT 1
         )
         AND p.status = 'published'
         AND p.published_revision_id IS NOT NULL
         AND p.published_at IS NOT NULL
         AND p.published_at <= ?
         AND pr.status = 'published'
         AND ${FRESH_AI_TRANSLATION}
       ORDER BY p.locale`,
    )
    .bind(postId, now)
    .all<{ locale: string; slug: string; updated_at: string }>();
  const rows: Array<{ locale: Locale; slug: string; updatedAt: string }> = [];
  for (const row of result.results ?? []) {
    if (isLocale(row.locale)) {
      rows.push({ locale: row.locale, slug: row.slug, updatedAt: row.updated_at });
    }
  }
  return rows;
}

export async function getPublishedTranslationsForGroup(
  db: D1Database,
  translationGroupId: string,
  now: string,
): Promise<Array<{ locale: Locale; slug: string; updatedAt: string }>> {
  const result = await db
    .prepare(
      `SELECT p.locale, p.slug, COALESCE(p.updated_at, p.published_at) AS updated_at
       FROM posts p
       JOIN post_revisions pr
         ON pr.id = p.published_revision_id
        AND pr.post_id = p.id
       LEFT JOIN posts origin ON origin.id = COALESCE(p.translation_group_id, p.id)
       WHERE COALESCE(p.translation_group_id, p.id) = ?
         AND p.status = 'published'
         AND p.published_revision_id IS NOT NULL
         AND p.published_at IS NOT NULL
         AND p.published_at <= ?
         AND pr.status = 'published'
         AND ${FRESH_AI_TRANSLATION}
       ORDER BY p.locale`,
    )
    .bind(translationGroupId, now)
    .all<{ locale: string; slug: string; updated_at: string }>();
  const rows: Array<{ locale: Locale; slug: string; updatedAt: string }> = [];
  for (const row of result.results ?? []) {
    if (isLocale(row.locale)) {
      rows.push({ locale: row.locale, slug: row.slug, updatedAt: row.updated_at });
    }
  }
  return rows;
}

export function groupCategoryPosts(
  categories: CategoryCountRow[],
  rows: MappedPostRow[],
): Array<{
  id: string;
  name: string;
  slug: string;
  description: string;
  postCount: number;
  posts: PostSummary[];
}> {
  const grouped = new Map<string, PostSummary[]>();
  for (const row of rows) {
    if (!row.category_id || !row.category_slug) continue;
    const list = grouped.get(row.category_id) ?? [];
    list.push(toPostSummary(row));
    grouped.set(row.category_id, list);
  }
  return categories.map((category) => ({
    id: category.id,
    name: category.name,
    slug: category.slug,
    description: category.description,
    postCount: category.post_count,
    posts: grouped.get(category.id) ?? [],
  }));
}

export function groupTagPosts(
  tags: TagCountRow[],
  rows: Array<MappedPostRow & { filter_tag_id: string }>,
): Array<{ id: string; name: string; slug: string; postCount: number; posts: PostSummary[] }> {
  const grouped = new Map<string, PostSummary[]>();
  for (const row of rows) {
    const list = grouped.get(row.filter_tag_id) ?? [];
    list.push(toPostSummary(row));
    grouped.set(row.filter_tag_id, list);
  }
  return tags.map((tag) => ({
    id: tag.id,
    name: tag.name,
    slug: tag.slug,
    postCount: tag.post_count,
    posts: grouped.get(tag.id) ?? [],
  }));
}
