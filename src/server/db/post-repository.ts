import type { Db } from './repository';
import { allocateUniqueSlug, isoNow, newId, parseJson, slugify, toJson } from './repository';
import type { PostSummary } from '@/ai/types/tool';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/config';

export type PostStatus = 'draft' | 'published';

export interface PostRecord {
  id: string;
  authorId: string | null;
  slug: string;
  status: PostStatus;
  locale: Locale;
  translationGroupId: string | null;
  categoryId: string | null;
  currentRevisionId: string | null;
  publishedRevisionId: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  revisionId: string;
  version: number;
  title: string;
  lexicalState: unknown;
  litexml: string;
  markdown: string;
  metadata: Record<string, unknown>;
  revisionStatus: 'draft' | 'published' | 'superseded';
  hasUnpublishedChanges: boolean;
}

export interface PostRevisionRecord {
  id: string;
  postId: string;
  version: number;
  title: string;
  lexicalState: unknown;
  litexml: string;
  markdown: string;
  metadata: Record<string, unknown>;
  status: 'draft' | 'published' | 'superseded';
  createdBy: string | null;
  createdAt: string;
}

export interface AdminPostSummary {
  id: string;
  title: string;
  slug: string;
  status: PostStatus;
  locale: Locale;
  translationGroupId: string | null;
  excerpt: string | null;
  updatedAt: string;
  publishedAt: string | null;
  category: { id: string; name: string; slug: string } | null;
}

export interface PostTranslationSummary {
  id: string;
  locale: Locale;
  slug: string;
  title: string;
  status: PostStatus;
  localeGroupId: string | null;
  updatedAt: string;
  hasUnpublishedChanges: boolean;
}

export type AttachPostTranslationFailure =
  | 'source_not_found'
  | 'target_not_found'
  | 'self'
  | 'same_locale'
  | 'target_linked'
  | 'locale_occupied'
  | 'conflict';

export type AttachPostTranslationResult =
  | {
      ok: true;
      source: PostRecord;
      target: PostRecord;
      groupId: string;
      previousGroupId: string;
      attached: boolean;
    }
  | { ok: false; reason: AttachPostTranslationFailure };

export interface AdminPostListResult {
  items: AdminPostSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

interface PostJoinRow {
  id: string;
  author_id: string | null;
  slug: string;
  status: PostStatus;
  locale: string;
  translation_group_id: string | null;
  category_id: string | null;
  current_revision_id: string | null;
  published_revision_id: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  revision_id: string;
  version: number;
  title: string;
  lexical_state_json: string;
  litexml: string;
  markdown: string;
  metadata_json: string;
  revision_status: 'draft' | 'published' | 'superseded';
}

interface PostRevisionRow {
  id: string;
  post_id: string;
  version: number;
  title: string;
  lexical_state_json: string;
  litexml: string;
  markdown: string;
  metadata_json: string;
  status: 'draft' | 'published' | 'superseded';
  created_by: string | null;
  created_at: string;
}

interface AdminPostRow {
  id: string;
  title: string | null;
  slug: string;
  status: PostStatus;
  locale: string;
  translation_group_id: string | null;
  metadata_json: string | null;
  updated_at: string;
  published_at: string | null;
  category_id: string | null;
  category_name: string | null;
  category_slug: string | null;
}

const CURRENT_JOIN = `FROM posts p JOIN post_revisions r ON r.id = p.current_revision_id`;
const PUBLISHED_JOIN = `FROM posts p JOIN post_revisions r ON r.id = p.published_revision_id`;
const POST_COLUMNS = `
  p.id, p.author_id, p.slug, p.status, p.locale, p.translation_group_id, p.category_id, p.current_revision_id, p.published_revision_id,
  p.created_at, p.updated_at, p.published_at,
  r.id AS revision_id, r.version, r.title, r.lexical_state_json, r.litexml, r.markdown,
  r.metadata_json, r.status AS revision_status`;

function mapPost(row: PostJoinRow): PostRecord {
  return {
    id: row.id,
    authorId: row.author_id,
    slug: row.slug,
    status: row.status,
    locale: isLocale(row.locale) ? row.locale : DEFAULT_LOCALE,
    translationGroupId: row.translation_group_id ?? row.id,
    categoryId: row.category_id,
    currentRevisionId: row.current_revision_id,
    publishedRevisionId: row.published_revision_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
    revisionId: row.revision_id,
    version: row.version,
    title: row.title,
    lexicalState: parseJson(row.lexical_state_json, {}),
    litexml: row.litexml,
    markdown: row.markdown,
    metadata: parseJson(row.metadata_json, {}),
    revisionStatus: row.revision_status,
    hasUnpublishedChanges:
      row.status === 'published' && row.published_revision_id !== row.current_revision_id,
  };
}

function mapRevision(row: PostRevisionRow): PostRevisionRecord {
  return {
    id: row.id,
    postId: row.post_id,
    version: row.version,
    title: row.title,
    lexicalState: parseJson(row.lexical_state_json, {}),
    litexml: row.litexml,
    markdown: row.markdown,
    metadata: parseJson(row.metadata_json, {}),
    status: row.status,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

function summaryFromRow(row: {
  id: string;
  title: string;
  slug: string;
  status: PostStatus;
  metadata_json: string;
  updated_at: string;
  published_at: string | null;
  locale: string;
  translation_group_id: string | null;
}): PostSummary {
  const metadata = parseJson<Record<string, unknown>>(row.metadata_json, {});
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    status: row.status,
    excerpt: typeof metadata.excerpt === 'string' ? metadata.excerpt : null,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
    locale: isLocale(row.locale) ? row.locale : DEFAULT_LOCALE,
    translationGroupId: row.translation_group_id ?? row.id,
  };
}

export class PostRepository {
  constructor(private readonly db: Db) {}

  async getCurrentById(id: string): Promise<PostRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${POST_COLUMNS} ${CURRENT_JOIN} WHERE p.id = ? LIMIT 1`)
      .bind(id)
      .first<PostJoinRow>();
    return row ? mapPost(row) : null;
  }

  async getPublishedById(id: string): Promise<PostRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT ${POST_COLUMNS} ${PUBLISHED_JOIN}
         WHERE p.id = ? AND p.status = 'published' AND p.published_revision_id IS NOT NULL LIMIT 1`,
      )
      .bind(id)
      .first<PostJoinRow>();
    return row ? mapPost(row) : null;
  }

  async getPublishedBySlug(
    slug: string,
    locale: Locale = DEFAULT_LOCALE,
  ): Promise<PostRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT ${POST_COLUMNS} ${PUBLISHED_JOIN}
         WHERE p.slug = ? AND p.locale = ? AND p.status = 'published' AND p.published_revision_id IS NOT NULL LIMIT 1`,
      )
      .bind(slug, locale)
      .first<PostJoinRow>();
    return row ? mapPost(row) : null;
  }

  async getCurrentByGroupAndLocale(
    translationGroupId: string,
    locale: Locale,
  ): Promise<PostRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT ${POST_COLUMNS} ${CURRENT_JOIN}
         WHERE p.translation_group_id = ? AND p.locale = ? LIMIT 1`,
      )
      .bind(translationGroupId, locale)
      .first<PostJoinRow>();
    return row ? mapPost(row) : null;
  }

  async listGroupTranslations(translationGroupId: string): Promise<PostTranslationSummary[]> {
    const { results } = await this.db
      .prepare(
        `SELECT p.id, p.locale, p.slug, p.status, p.translation_group_id, p.updated_at,
                r.title, r.status AS revision_status,
                CASE WHEN p.status = 'published' AND p.published_revision_id IS NOT NULL
                  AND p.published_revision_id != p.current_revision_id THEN 1 ELSE 0 END AS has_changes
         FROM posts p JOIN post_revisions r ON r.id = p.current_revision_id
         WHERE p.translation_group_id = ?
         ORDER BY p.locale, p.updated_at DESC`,
      )
      .bind(translationGroupId)
      .all<{
        id: string;
        locale: string;
        slug: string;
        status: PostStatus;
        translation_group_id: string | null;
        updated_at: string;
        title: string;
        revision_status: string;
        has_changes: number;
      }>();
    return (results ?? []).map((row) => ({
      id: row.id,
      locale: isLocale(row.locale) ? row.locale : DEFAULT_LOCALE,
      slug: row.slug,
      title: row.title,
      status: row.status,
      localeGroupId: row.translation_group_id,
      updatedAt: row.updated_at,
      hasUnpublishedChanges: Number(row.has_changes) === 1,
    }));
  }

  /**
   * Creates a draft translation of an existing post for `targetLocale`. If a
   * translation already exists in the same translation group and locale it is
   * returned unchanged (`created: false`). The new row copies the current
   * revision and taxonomy relations and stays a draft until published.
   */
  async createTranslation(
    sourceId: string,
    targetLocale: Locale,
    actorId: string | null,
  ): Promise<{ record: PostRecord; created: boolean } | null> {
    const source = await this.getCurrentById(sourceId);
    if (!source) return null;
    if (source.locale === targetLocale) return { record: source, created: false };
    const groupId = source.translationGroupId ?? source.id;
    const existing = await this.getCurrentByGroupAndLocale(groupId, targetLocale);
    if (existing) return { record: existing, created: false };

    const sourceRevision = await this.db
      .prepare(
        `SELECT title, lexical_state_json, litexml, markdown, metadata_json
         FROM post_revisions WHERE id = ? LIMIT 1`,
      )
      .bind(source.revisionId)
      .first<{
        title: string;
        lexical_state_json: string;
        litexml: string;
        markdown: string;
        metadata_json: string;
      }>();
    if (!sourceRevision) return null;

    const id = newId();
    const revisionId = newId();
    const now = isoNow();
    if (!source.translationGroupId) {
      await this.db
        .prepare('UPDATE posts SET translation_group_id = ? WHERE id = ?')
        .bind(groupId, source.id)
        .run();
    }
    const conflict = await this.db
      .prepare('SELECT id FROM posts WHERE locale = ? AND slug = ? LIMIT 1')
      .bind(targetLocale, source.slug)
      .first<{ id: string }>();
    const slug = conflict
      ? await allocateUniqueSlug(this.db, 'posts', source.slug, targetLocale)
      : source.slug;
    const tagRows = await this.db
      .prepare('SELECT tag_id FROM post_tags WHERE post_id = ?')
      .bind(source.id)
      .all<{ tag_id: string }>();

    const statements = [
      this.db
        .prepare(
          `INSERT INTO posts
            (id, author_id, slug, status, category_id, current_revision_id, created_at, updated_at, locale, translation_group_id)
           VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          actorId ?? source.authorId,
          slug,
          source.categoryId,
          revisionId,
          now,
          now,
          targetLocale,
          groupId,
        ),
      this.db
        .prepare(
          `INSERT INTO post_revisions
            (id, post_id, version, title, lexical_state_json, litexml, markdown, metadata_json, status, created_by, created_at)
           VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
        )
        .bind(
          revisionId,
          id,
          sourceRevision.title,
          sourceRevision.lexical_state_json,
          sourceRevision.litexml,
          sourceRevision.markdown,
          sourceRevision.metadata_json,
          actorId,
          now,
        ),
    ];
    for (const tag of tagRows.results ?? []) {
      statements.push(
        this.db
          .prepare('INSERT OR IGNORE INTO post_tags (post_id, tag_id, created_at) VALUES (?, ?, ?)')
          .bind(id, tag.tag_id, now),
      );
    }
    try {
      await this.db.batch(statements);
    } catch (error) {
      // A concurrent request may have inserted the same (group, locale).
      // Return that row instead of creating a duplicate.
      const raced = await this.getCurrentByGroupAndLocale(groupId, targetLocale);
      if (raced) return { record: raced, created: false };
      throw error;
    }
    const record = await this.getCurrentById(id);
    if (!record) return null;
    return { record, created: true };
  }

  /**
   * Attaches an independent single-member post group to the source's group so
   * both rows become translations of each other. Content, slugs, revisions and
   * publication state stay untouched; only translation_group_id changes.
   */
  async attachTranslation(
    sourceId: string,
    targetId: string,
  ): Promise<AttachPostTranslationResult> {
    const source = await this.getCurrentById(sourceId);
    if (!source) return { ok: false, reason: 'source_not_found' };
    if (sourceId === targetId) return { ok: false, reason: 'self' };
    const target = await this.getCurrentById(targetId);
    if (!target) return { ok: false, reason: 'target_not_found' };
    if (target.locale === source.locale) return { ok: false, reason: 'same_locale' };

    const groupId = source.translationGroupId ?? source.id;
    const previousGroupId = target.translationGroupId ?? target.id;
    const existing = await this.getCurrentByGroupAndLocale(groupId, target.locale);
    if (existing) {
      return existing.id === target.id
        ? { ok: true, source, target: existing, groupId, previousGroupId, attached: false }
        : { ok: false, reason: 'locale_occupied' };
    }

    const groupSize = await this.db
      .prepare(
        `SELECT COUNT(*) AS total FROM posts
         WHERE COALESCE(translation_group_id, id) = ?`,
      )
      .bind(previousGroupId)
      .first<{ total: number }>();
    if (Number(groupSize?.total ?? 0) !== 1) {
      return { ok: false, reason: 'target_linked' };
    }

    const statements = [
      this.db
        .prepare(
          `UPDATE posts SET translation_group_id = ?
           WHERE id = ? AND translation_group_id IS NULL`,
        )
        .bind(groupId, source.id),
      this.db
        .prepare(
          `UPDATE posts SET translation_group_id = ?
           WHERE id = ? AND (translation_group_id IS NULL OR translation_group_id = ?)`,
        )
        .bind(groupId, target.id, previousGroupId),
    ];
    try {
      await this.db.batch(statements);
    } catch (error) {
      const raced = await this.getCurrentByGroupAndLocale(groupId, target.locale);
      if (raced && raced.id !== target.id) return { ok: false, reason: 'locale_occupied' };
      console.error('[posts] attach translation failed', error);
      return { ok: false, reason: 'conflict' };
    }
    const [freshSource, freshTarget] = await Promise.all([
      this.getCurrentById(source.id),
      this.getCurrentById(target.id),
    ]);
    if (
      !freshSource ||
      !freshTarget ||
      (freshTarget.translationGroupId ?? freshTarget.id) !== groupId
    ) {
      return { ok: false, reason: 'conflict' };
    }
    return {
      ok: true,
      source: freshSource,
      target: freshTarget,
      groupId,
      previousGroupId,
      attached: true,
    };
  }

  async listPublished(limit = 50): Promise<PostSummary[]> {
    const { results } = await this.db
      .prepare(
        `SELECT p.id, r.title, p.slug, p.status, r.metadata_json, p.updated_at, p.published_at,
                p.locale, p.translation_group_id
         FROM posts p JOIN post_revisions r ON r.id = p.published_revision_id
         WHERE p.status = 'published' AND p.published_revision_id IS NOT NULL
         ORDER BY p.published_at DESC, p.updated_at DESC LIMIT ?`,
      )
      .bind(Math.min(Math.max(limit, 1), 200))
      .all<Parameters<typeof summaryFromRow>[0]>();
    return (results ?? []).map(summaryFromRow);
  }

  async listAll(input: { limit?: number; status?: PostStatus } = {}): Promise<PostSummary[]> {
    const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
    const sql = input.status
      ? `SELECT p.id, r.title, p.slug, p.status, r.metadata_json, p.updated_at, p.published_at,
                p.locale, p.translation_group_id
         FROM posts p JOIN post_revisions r ON r.id = p.current_revision_id
         WHERE p.status = ? ORDER BY p.updated_at DESC LIMIT ?`
      : `SELECT p.id, r.title, p.slug, p.status, r.metadata_json, p.updated_at, p.published_at,
                p.locale, p.translation_group_id
         FROM posts p JOIN post_revisions r ON r.id = p.current_revision_id
         ORDER BY p.updated_at DESC LIMIT ?`;
    const statement = this.db.prepare(sql);
    const bound = input.status ? statement.bind(input.status, limit) : statement.bind(limit);
    const { results } = await bound.all<Parameters<typeof summaryFromRow>[0]>();
    return (results ?? []).map(summaryFromRow);
  }

  async search(input: {
    query?: string;
    status?: PostStatus;
    limit: number;
  }): Promise<PostSummary[]> {
    const query = input.query?.trim() || null;
    const pattern = query ? `%${query.replace(/[\\%_]/g, '\\$&')}%` : null;
    const status = input.status ?? null;
    const { results } = await this.db
      .prepare(
        `SELECT p.id, r.title, p.slug, p.status, r.metadata_json, p.updated_at, p.published_at,
                p.locale, p.translation_group_id
         FROM posts p JOIN post_revisions r ON r.id = p.current_revision_id
         WHERE (? IS NULL OR p.status = ?)
           AND (? IS NULL OR r.title LIKE ? ESCAPE '\\' OR r.markdown LIKE ? ESCAPE '\\' OR r.litexml LIKE ? ESCAPE '\\')
         ORDER BY p.updated_at DESC LIMIT ?`,
      )
      .bind(status, status, pattern, pattern, pattern, pattern, Math.min(Math.max(input.limit, 1), 50))
      .all<Parameters<typeof summaryFromRow>[0]>();
    return (results ?? []).map(summaryFromRow);
  }

  /**
   * Paginated admin listing. Public pages must never use this method: it reads
   * current draft revisions and exposes raw titles for every status.
   */
  async listAdmin(input: {
    query?: string;
    status?: PostStatus;
    categorySlug?: string;
    locale?: Locale;
    page?: number;
    pageSize?: number;
  }): Promise<AdminPostListResult> {
    const query = input.query?.trim() || null;
    const pattern = query ? `%${query.replace(/[\\%_]/g, '\\$&')}%` : null;
    const status = input.status ?? null;
    const categorySlug = input.categorySlug?.trim() || null;
    const locale = input.locale ?? null;
    const pageSize = Math.min(Math.max(input.pageSize ?? 20, 1), 100);
    const requestedPage = Math.max(input.page ?? 1, 1);
    const joins = `FROM posts p
      LEFT JOIN post_revisions r ON r.id = p.current_revision_id
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN category_translations ct ON ct.category_id = c.id AND ct.locale = p.locale`;
    const where = `WHERE (? IS NULL OR p.status = ?)
      AND (? IS NULL OR c.slug = ?)
      AND (? IS NULL OR p.locale = ?)
      AND (
        ? IS NULL
        OR r.title LIKE ? ESCAPE '\\'
        OR r.markdown LIKE ? ESCAPE '\\'
        OR r.litexml LIKE ? ESCAPE '\\'
      )`;
    const bindings = [
      status,
      status,
      categorySlug,
      categorySlug,
      locale,
      locale,
      pattern,
      pattern,
      pattern,
      pattern,
    ] as const;

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS total ${joins} ${where}`)
      .bind(...bindings)
      .first<{ total: number }>();
    const total = Number(countRow?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, totalPages);

    const { results } = await this.db
      .prepare(
        `SELECT p.id, r.title, p.slug, p.status, p.locale, p.translation_group_id,
                r.metadata_json, p.updated_at, p.published_at,
                c.id AS category_id, COALESCE(NULLIF(ct.name, ''), c.name) AS category_name, c.slug AS category_slug
         ${joins} ${where}
         ORDER BY p.updated_at DESC, p.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...bindings, pageSize, (page - 1) * pageSize)
      .all<AdminPostRow>();

    const items: AdminPostSummary[] = (results ?? []).map((row) => {
      const metadata = parseJson<Record<string, unknown>>(row.metadata_json, {});
      const rowLocale: Locale = isLocale(row.locale) ? row.locale : DEFAULT_LOCALE;
      return {
        id: row.id,
        title: row.title ?? '',
        slug: row.slug,
        status: row.status,
        locale: rowLocale,
        translationGroupId: row.translation_group_id ?? row.id,
        excerpt: typeof metadata.excerpt === 'string' ? metadata.excerpt : null,
        updatedAt: row.updated_at,
        publishedAt: row.published_at,
        category:
          row.category_id && row.category_name && row.category_slug
            ? { id: row.category_id, name: row.category_name, slug: row.category_slug }
            : null,
      };
    });

    return { items, total, page, pageSize, totalPages };
  }

  async countByStatus(): Promise<{ total: number; published: number; draft: number }> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END), 0) AS published,
                COALESCE(SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END), 0) AS draft
         FROM posts`,
      )
      .first<{ total: number; published: number; draft: number }>();
    return {
      total: Number(row?.total ?? 0),
      published: Number(row?.published ?? 0),
      draft: Number(row?.draft ?? 0),
    };
  }

  async countPublishedSince(sinceIso: string): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS total FROM posts
         WHERE status = 'published' AND published_revision_id IS NOT NULL AND published_at >= ?`,
      )
      .bind(sinceIso)
      .first<{ total: number }>();
    return Number(row?.total ?? 0);
  }

  /**
   * Deletes only the matching post ids and their revisions/tag links. The
   * caller is responsible for authorization and audit logging.
   */
  async deletePosts(ids: string[]): Promise<number> {
    const unique = [...new Set(ids)].filter(Boolean);
    if (unique.length === 0) return 0;
    const placeholders = unique.map(() => '?').join(', ');
    const { results } = await this.db
      .prepare(`SELECT id FROM posts WHERE id IN (${placeholders})`)
      .bind(...unique)
      .all<{ id: string }>();
    const existing = (results ?? []).map((row) => row.id);
    if (existing.length === 0) return 0;
    const statements = existing.flatMap((id) => [
      this.db.prepare('DELETE FROM post_tags WHERE post_id = ?').bind(id),
      this.db.prepare('DELETE FROM post_revisions WHERE post_id = ?').bind(id),
      this.db.prepare('DELETE FROM posts WHERE id = ?').bind(id),
    ]);
    await this.db.batch(statements);
    return existing.length;
  }

  async updateSlug(postId: string, desiredSlug: string): Promise<PostRecord | null> {
    const existing = await this.getCurrentById(postId);
    if (!existing) return null;
    const requested = desiredSlug.trim();
    if (!requested || requested === existing.slug) return existing;
    const slug = await allocateUniqueSlug(this.db, 'posts', requested, existing.locale);
    await this.db
      .prepare('UPDATE posts SET slug = ?, updated_at = ? WHERE id = ?')
      .bind(slug, isoNow(), postId)
      .run();
    return this.getCurrentById(postId);
  }

  async createDraft(input: {
    authorId: string | null;
    title: string;
    slug?: string;
    locale?: Locale;
    lexicalState: unknown;
    litexml: string;
    markdown: string;
    metadata: Record<string, unknown>;
  }): Promise<PostRecord> {
    const id = newId();
    const revisionId = newId();
    const now = isoNow();
    const locale = input.locale ?? DEFAULT_LOCALE;
    const slug = await allocateUniqueSlug(
      this.db,
      'posts',
      input.slug?.trim() ? input.slug : input.title,
      locale,
    );
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO posts
            (id, author_id, slug, status, current_revision_id, created_at, updated_at, locale, translation_group_id)
           VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
        )
        .bind(id, input.authorId, slug, revisionId, now, now, locale, id),
      this.db
        .prepare(
          `INSERT INTO post_revisions
            (id, post_id, version, title, lexical_state_json, litexml, markdown, metadata_json, status, created_by, created_at)
           VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
        )
        .bind(
          revisionId,
          id,
          input.title,
          JSON.stringify(input.lexicalState ?? {}),
          input.litexml,
          input.markdown,
          toJson(input.metadata),
          input.authorId,
          now,
        ),
    ]);
    const record = await this.getCurrentById(id);
    if (!record) throw new Error('Failed to create post draft');
    return record;
  }

  async createDraftRevision(input: {
    postId: string;
    title?: string;
    lexicalState?: unknown;
    litexml?: string;
    markdown?: string;
    metadata?: Record<string, unknown>;
    actorId: string | null;
  }): Promise<PostRecord | null> {
    const head = await this.db
      .prepare(
        `SELECT p.id, p.current_revision_id, r.status AS revision_status, r.title, r.lexical_state_json,
                r.litexml, r.markdown, r.metadata_json
         FROM posts p JOIN post_revisions r ON r.id = p.current_revision_id
         WHERE p.id = ? LIMIT 1`,
      )
      .bind(input.postId)
      .first<{
        id: string;
        current_revision_id: string;
        revision_status: 'draft' | 'published' | 'superseded';
        title: string;
        lexical_state_json: string;
        litexml: string;
        markdown: string;
        metadata_json: string;
      }>();
    if (!head) return null;
    const versionRow = await this.db
      .prepare('SELECT COALESCE(MAX(version), 0) AS max_version FROM post_revisions WHERE post_id = ?')
      .bind(input.postId)
      .first<{ max_version: number }>();
    const nextVersion = Number(versionRow?.max_version ?? 0) + 1;
    const revisionId = newId();
    const now = isoNow();
    const statements = [];
    if (head.revision_status === 'draft') {
      statements.push(
        this.db
          .prepare("UPDATE post_revisions SET status = 'superseded' WHERE id = ? AND status = 'draft'")
          .bind(head.current_revision_id),
      );
    }
    statements.push(
      this.db
        .prepare(
          `INSERT INTO post_revisions
            (id, post_id, version, title, lexical_state_json, litexml, markdown, metadata_json, status, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
        )
        .bind(
          revisionId,
          input.postId,
          nextVersion,
          input.title ?? head.title,
          JSON.stringify(input.lexicalState ?? parseJson(head.lexical_state_json, {})),
          input.litexml ?? head.litexml,
          input.markdown ?? head.markdown,
          input.metadata ? toJson(input.metadata) : head.metadata_json,
          input.actorId,
          now,
        ),
    );
    statements.push(
      this.db
        .prepare('UPDATE posts SET current_revision_id = ?, updated_at = ? WHERE id = ?')
        .bind(revisionId, now, input.postId),
    );
    await this.db.batch(statements);
    return this.getCurrentById(input.postId);
  }

  async publish(postId: string): Promise<PostRecord | null> {
    const post = await this.getCurrentById(postId);
    if (!post) return null;
    if (post.status === 'published' && post.publishedRevisionId === post.currentRevisionId) {
      return post;
    }
    const now = isoNow();
    const statements = [];
    if (post.publishedRevisionId && post.publishedRevisionId !== post.currentRevisionId) {
      statements.push(
        this.db
          .prepare("UPDATE post_revisions SET status = 'superseded' WHERE id = ? AND status = 'published'")
          .bind(post.publishedRevisionId),
      );
    }
    statements.push(
      this.db
        .prepare("UPDATE post_revisions SET status = 'published' WHERE id = ?")
        .bind(post.currentRevisionId),
    );
    statements.push(
      this.db
        .prepare(
          `UPDATE posts SET status = 'published', published_revision_id = current_revision_id,
             published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ?`,
        )
        .bind(now, now, postId),
    );
    await this.db.batch(statements);
    return this.getCurrentById(postId);
  }

  /**
   * Changes only the post-level publication time. This does not create a new
   * content revision; public ordering/visibility reads published_at directly,
   * and publish() preserves a preset date through COALESCE.
   */
  async setPublishedAt(
    postId: string,
    publishedAt: string | null,
  ): Promise<PostRecord | null> {
    const now = isoNow();
    await this.db
      .prepare('UPDATE posts SET published_at = ?, updated_at = ? WHERE id = ?')
      .bind(publishedAt, now, postId)
      .run();
    return this.getCurrentById(postId);
  }

  async listRevisions(postId: string): Promise<PostRevisionRecord[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM post_revisions WHERE post_id = ? ORDER BY version DESC')
      .bind(postId)
      .all<PostRevisionRow>();
    return (results ?? []).map(mapRevision);
  }

  async getTaxonomy(postId: string): Promise<{
    category: { id: string; name: string; slug: string } | null;
    tags: Array<{ id: string; name: string; slug: string }>;
  }> {
    const category = await this.db
      .prepare(
        `SELECT c.id, COALESCE(NULLIF(ct.name, ''), c.name) AS name, c.slug FROM posts p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN category_translations ct ON ct.category_id = c.id AND ct.locale = p.locale
         WHERE p.id = ?`,
      )
      .bind(postId)
      .first<{ id: string | null; name: string | null; slug: string | null }>();
    const { results } = await this.db
      .prepare(
        `SELECT t.id, COALESCE(NULLIF(tt.name, ''), t.name) AS name, t.slug FROM post_tags pt
         JOIN posts p ON p.id = pt.post_id
         JOIN tags t ON t.id = pt.tag_id
         LEFT JOIN tag_translations tt ON tt.tag_id = t.id AND tt.locale = p.locale
         WHERE pt.post_id = ? ORDER BY name`,
      )
      .bind(postId)
      .all<{ id: string; name: string; slug: string }>();
    return {
      category:
        category?.id && category.name && category.slug
          ? { id: category.id, name: category.name, slug: category.slug }
          : null,
      tags: results ?? [],
    };
  }

  /**
   * Syncs the normalized category/tags tables. Category and tag names come from
   * validated metadata; this is the only place AI- or editor-provided taxonomy
   * enters the relational model.
   */
  async setTaxonomy(
    postId: string,
    input: { category?: string | null; tags?: string[] | null },
  ): Promise<void> {
    const now = isoNow();
    const postRow = await this.db
      .prepare('SELECT locale FROM posts WHERE id = ? LIMIT 1')
      .bind(postId)
      .first<{ locale: string }>();
    const locale: Locale = postRow && isLocale(postRow.locale) ? postRow.locale : DEFAULT_LOCALE;
    if (input.category !== undefined) {
      if (input.category === null || input.category.trim() === '') {
        await this.db.prepare('UPDATE posts SET category_id = NULL WHERE id = ?').bind(postId).run();
      } else {
        const name = input.category.trim().slice(0, 80);
        const slug = slugify(name, 'category');
        const category = await this.findOrCreateCategory(name, slug, locale, now);
        if (category) {
          await this.db
            .prepare('UPDATE posts SET category_id = ? WHERE id = ?')
            .bind(category.id, postId)
            .run();
        }
      }
    }
    if (input.tags !== undefined) {
      const tagNames = [
        ...new Set(
          (input.tags ?? [])
            .map((tag) => tag.trim().slice(0, 40))
            .filter((tag) => tag.length > 0),
        ),
      ].slice(0, 20);
      const tagIds: string[] = [];
      for (const name of tagNames) {
        const slug = slugify(name, 'tag');
        const tag = await this.findOrCreateTag(name, slug, locale, now);
        if (tag) tagIds.push(tag.id);
      }
      const statements = [this.db.prepare('DELETE FROM post_tags WHERE post_id = ?').bind(postId)];
      for (const tagId of tagIds) {
        statements.push(
          this.db
            .prepare('INSERT OR IGNORE INTO post_tags (post_id, tag_id, created_at) VALUES (?, ?, ?)')
            .bind(postId, tagId, now),
        );
      }
      await this.db.batch(statements);
    }
  }

  private async findOrCreateCategory(
    name: string,
    slug: string,
    locale: Locale,
    now: string,
  ): Promise<{ id: string } | null> {
    const existing = await this.db
      .prepare(
        `SELECT c.id FROM categories c
         LEFT JOIN category_translations ct ON ct.category_id = c.id AND ct.locale = ?
         WHERE c.slug = ? OR lower(ct.name) = lower(?) LIMIT 1`,
      )
      .bind(locale, slug, name)
      .first<{ id: string }>();
    if (existing) return existing;
    const id = newId();
    await this.db
      .prepare(
        'INSERT OR IGNORE INTO categories (id, name, slug, description, created_at) VALUES (?, ?, ?, NULL, ?)',
      )
      .bind(id, name, slug, now)
      .run();
    const created = await this.db
      .prepare('SELECT id FROM categories WHERE slug = ? LIMIT 1')
      .bind(slug)
      .first<{ id: string }>();
    if (created && locale !== DEFAULT_LOCALE) {
      await this.db
        .prepare(
          `INSERT INTO category_translations (category_id, locale, name, description, updated_at)
           VALUES (?, ?, ?, NULL, ?)
           ON CONFLICT(category_id, locale) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
        )
        .bind(created.id, locale, name, now)
        .run();
    }
    return created;
  }

  private async findOrCreateTag(
    name: string,
    slug: string,
    locale: Locale,
    now: string,
  ): Promise<{ id: string } | null> {
    const existing = await this.db
      .prepare(
        `SELECT t.id FROM tags t
         LEFT JOIN tag_translations tt ON tt.tag_id = t.id AND tt.locale = ?
         WHERE t.slug = ? OR lower(tt.name) = lower(?) LIMIT 1`,
      )
      .bind(locale, slug, name)
      .first<{ id: string }>();
    if (existing) return existing;
    const id = newId();
    await this.db
      .prepare('INSERT OR IGNORE INTO tags (id, name, slug, created_at) VALUES (?, ?, ?, ?)')
      .bind(id, name, slug, now)
      .run();
    const created = await this.db
      .prepare('SELECT id FROM tags WHERE slug = ? LIMIT 1')
      .bind(slug)
      .first<{ id: string }>();
    if (created && locale !== DEFAULT_LOCALE) {
      await this.db
        .prepare(
          `INSERT INTO tag_translations (tag_id, locale, name, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(tag_id, locale) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
        )
        .bind(created.id, locale, name, now)
        .run();
    }
    return created;
  }
}
