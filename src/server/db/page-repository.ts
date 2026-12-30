import type { Db } from './repository';
import { allocateUniqueSlug, isoNow, newId, parseJson } from './repository';
import type { PageSchemaDocument } from '@/ai/types/tool';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/config';

export type PageStatus = 'draft' | 'published';

export interface PageRecordDb {
  id: string;
  authorId: string | null;
  slug: string;
  status: PageStatus;
  locale: Locale;
  translationGroupId: string | null;
  currentRevisionId: string | null;
  publishedRevisionId: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  revisionId: string;
  version: number;
  title: string;
  schema: PageSchemaDocument;
  revisionStatus: 'draft' | 'published' | 'superseded';
  hasUnpublishedChanges: boolean;
}

interface PageJoinRow {
  id: string;
  author_id: string | null;
  slug: string;
  status: PageStatus;
  locale: string;
  translation_group_id: string | null;
  current_revision_id: string | null;
  published_revision_id: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  revision_id: string;
  version: number;
  title: string;
  schema_json: string;
  revision_status: 'draft' | 'published' | 'superseded';
}

const CURRENT_JOIN = `FROM pages p JOIN page_revisions r ON r.id = p.current_revision_id`;
const PUBLISHED_JOIN = `FROM pages p JOIN page_revisions r ON r.id = p.published_revision_id`;
const PAGE_COLUMNS = `
  p.id, p.author_id, p.slug, p.status, p.locale, p.translation_group_id, p.current_revision_id, p.published_revision_id,
  p.created_at, p.updated_at, p.published_at,
  r.id AS revision_id, r.version, r.title, r.schema_json, r.status AS revision_status`;

function mapPage(row: PageJoinRow): PageRecordDb {
  return {
    id: row.id,
    authorId: row.author_id,
    slug: row.slug,
    status: row.status,
    locale: isLocale(row.locale) ? row.locale : DEFAULT_LOCALE,
    translationGroupId: row.translation_group_id ?? row.id,
    currentRevisionId: row.current_revision_id,
    publishedRevisionId: row.published_revision_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
    revisionId: row.revision_id,
    version: row.version,
    title: row.title,
    schema: parseJson<PageSchemaDocument>(row.schema_json, {
      version: 1,
      title: row.title,
      sections: [],
    }),
    revisionStatus: row.revision_status,
    hasUnpublishedChanges:
      row.status === 'published' && row.published_revision_id !== row.current_revision_id,
  };
}

export interface PageTranslationSummary {
  id: string;
  locale: Locale;
  slug: string;
  title: string;
  status: PageStatus;
  updatedAt: string;
  hasUnpublishedChanges: boolean;
}

export type AttachPageTranslationFailure =
  | 'source_not_found'
  | 'target_not_found'
  | 'self'
  | 'same_locale'
  | 'target_linked'
  | 'locale_occupied'
  | 'conflict';

export type AttachPageTranslationResult =
  | {
      ok: true;
      source: PageRecordDb;
      target: PageRecordDb;
      groupId: string;
      previousGroupId: string;
      attached: boolean;
    }
  | { ok: false; reason: AttachPageTranslationFailure };

export class PageRepository {
  constructor(private readonly db: Db) {}

  async getCurrentById(id: string): Promise<PageRecordDb | null> {
    const row = await this.db
      .prepare(`SELECT ${PAGE_COLUMNS} ${CURRENT_JOIN} WHERE p.id = ? LIMIT 1`)
      .bind(id)
      .first<PageJoinRow>();
    return row ? mapPage(row) : null;
  }

  async getCurrentBySlug(
    slug: string,
    locale: Locale = DEFAULT_LOCALE,
  ): Promise<PageRecordDb | null> {
    const row = await this.db
      .prepare(`SELECT ${PAGE_COLUMNS} ${CURRENT_JOIN} WHERE p.slug = ? AND p.locale = ? LIMIT 1`)
      .bind(slug, locale)
      .first<PageJoinRow>();
    return row ? mapPage(row) : null;
  }

  async getCurrentByGroupAndLocale(
    translationGroupId: string,
    locale: Locale,
  ): Promise<PageRecordDb | null> {
    const row = await this.db
      .prepare(
        `SELECT ${PAGE_COLUMNS} ${CURRENT_JOIN}
         WHERE p.translation_group_id = ? AND p.locale = ? LIMIT 1`,
      )
      .bind(translationGroupId, locale)
      .first<PageJoinRow>();
    return row ? mapPage(row) : null;
  }

  async listGroupTranslations(translationGroupId: string): Promise<PageTranslationSummary[]> {
    const { results } = await this.db
      .prepare(
        `SELECT p.id, p.locale, p.slug, p.status, p.updated_at, r.title,
                CASE WHEN p.status = 'published' AND p.published_revision_id IS NOT NULL
                  AND p.published_revision_id != p.current_revision_id THEN 1 ELSE 0 END AS has_changes
         FROM pages p JOIN page_revisions r ON r.id = p.current_revision_id
         WHERE p.translation_group_id = ?
         ORDER BY p.locale, p.updated_at DESC`,
      )
      .bind(translationGroupId)
      .all<{
        id: string;
        locale: string;
        slug: string;
        status: PageStatus;
        updated_at: string;
        title: string;
        has_changes: number;
      }>();
    return (results ?? []).map((row) => ({
      id: row.id,
      locale: isLocale(row.locale) ? row.locale : DEFAULT_LOCALE,
      slug: row.slug,
      title: row.title,
      status: row.status,
      updatedAt: row.updated_at,
      hasUnpublishedChanges: Number(row.has_changes) === 1,
    }));
  }

  /**
   * Creates a draft translation of a page for `targetLocale`, reusing the
   * source slug (unique per locale) and copying the current revision schema.
   * Existing translations are returned unchanged with `created: false`.
   */
  async createTranslation(
    sourceId: string,
    targetLocale: Locale,
    actorId: string | null,
  ): Promise<{ record: PageRecordDb; created: boolean } | null> {
    const source = await this.getCurrentById(sourceId);
    if (!source) return null;
    if (source.locale === targetLocale) return { record: source, created: false };
    const groupId = source.translationGroupId ?? source.id;
    const existing = await this.getCurrentByGroupAndLocale(groupId, targetLocale);
    if (existing) return { record: existing, created: false };

    const sourceRevision = await this.db
      .prepare('SELECT title, schema_json FROM page_revisions WHERE id = ? LIMIT 1')
      .bind(source.revisionId)
      .first<{ title: string; schema_json: string }>();
    if (!sourceRevision) return null;

    const id = newId();
    const revisionId = newId();
    const now = isoNow();
    if (!source.translationGroupId) {
      await this.db
        .prepare('UPDATE pages SET translation_group_id = ? WHERE id = ?')
        .bind(groupId, source.id)
        .run();
    }
    const conflict = await this.db
      .prepare('SELECT id FROM pages WHERE locale = ? AND slug = ? LIMIT 1')
      .bind(targetLocale, source.slug)
      .first<{ id: string }>();
    const slug = conflict
      ? await allocateUniqueSlug(this.db, 'pages', source.slug, targetLocale)
      : source.slug;

    try {
      await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO pages
              (id, author_id, slug, status, current_revision_id, created_at, updated_at, locale, translation_group_id)
             VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
          )
          .bind(id, actorId ?? source.authorId, slug, revisionId, now, now, targetLocale, groupId),
        this.db
          .prepare(
            `INSERT INTO page_revisions (id, page_id, version, title, schema_json, status, created_by, created_at)
             VALUES (?, ?, 1, ?, ?, 'draft', ?, ?)`,
          )
          .bind(revisionId, id, sourceRevision.title, sourceRevision.schema_json, actorId, now),
      ]);
    } catch (error) {
      const raced = await this.getCurrentByGroupAndLocale(groupId, targetLocale);
      if (raced) return { record: raced, created: false };
      throw error;
    }
    const record = await this.getCurrentById(id);
    if (!record) return null;
    return { record, created: true };
  }

  /**
   * Attaches an independent single-member page group to the current group.
   * Only the group relationship changes; revisions and publish state remain.
   */
  async attachTranslation(
    sourceId: string,
    targetId: string,
  ): Promise<AttachPageTranslationResult> {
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
        `SELECT COUNT(*) AS total FROM pages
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
          `UPDATE pages SET translation_group_id = ?
           WHERE id = ? AND translation_group_id IS NULL`,
        )
        .bind(groupId, source.id),
      this.db
        .prepare(
          `UPDATE pages SET translation_group_id = ?
           WHERE id = ? AND (translation_group_id IS NULL OR translation_group_id = ?)`,
        )
        .bind(groupId, target.id, previousGroupId),
    ];
    try {
      await this.db.batch(statements);
    } catch (error) {
      const raced = await this.getCurrentByGroupAndLocale(groupId, target.locale);
      if (raced && raced.id !== target.id) return { ok: false, reason: 'locale_occupied' };
      console.error('[pages] attach translation failed', error);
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

  async getPublishedTranslationsForGroup(
    translationGroupId: string,
  ): Promise<Array<{ locale: Locale; slug: string; updatedAt: string }>> {
    const { results } = await this.db
      .prepare(
        `SELECT p.locale, p.slug, COALESCE(p.published_at, p.updated_at) AS updated_at
         FROM pages p
         WHERE p.translation_group_id = ?
           AND p.status = 'published'
           AND p.published_revision_id IS NOT NULL
         ORDER BY p.locale`,
      )
      .bind(translationGroupId)
      .all<{ locale: string; slug: string; updated_at: string }>();
    const rows: Array<{ locale: Locale; slug: string; updatedAt: string }> = [];
    for (const row of results ?? []) {
      if (isLocale(row.locale)) {
        rows.push({ locale: row.locale, slug: row.slug, updatedAt: row.updated_at });
      }
    }
    return rows;
  }

  async getPublishedTranslationsForPage(
    pageId: string,
  ): Promise<Array<{ locale: Locale; slug: string; updatedAt: string }>> {
    const { results } = await this.db
      .prepare(
        `SELECT p.locale, p.slug, COALESCE(p.published_at, p.updated_at) AS updated_at
         FROM pages p
         WHERE COALESCE(p.translation_group_id, p.id) = (
             SELECT COALESCE(translation_group_id, id) FROM pages WHERE id = ? LIMIT 1
           )
           AND p.status = 'published'
           AND p.published_revision_id IS NOT NULL
         ORDER BY p.locale`,
      )
      .bind(pageId)
      .all<{ locale: string; slug: string; updated_at: string }>();
    const rows: Array<{ locale: Locale; slug: string; updatedAt: string }> = [];
    for (const row of results ?? []) {
      if (isLocale(row.locale)) {
        rows.push({ locale: row.locale, slug: row.slug, updatedAt: row.updated_at });
      }
    }
    return rows;
  }

  /** Published page rows across all locales, used for the sitemap. */
  async listPublishedTranslationRows(): Promise<
    Array<{
      translation_group_id: string;
      locale: Locale;
      slug: string;
      updated_at: string;
      is_original: boolean;
    }>
  > {
    const { results } = await this.db
      .prepare(
        `SELECT COALESCE(p.translation_group_id, p.id) AS translation_group_id, p.locale, p.slug,
                COALESCE(p.published_at, p.updated_at) AS updated_at,
                CASE WHEN p.id = COALESCE(p.translation_group_id, p.id) THEN 1 ELSE 0 END AS is_original
          FROM pages p
         JOIN page_revisions r ON r.id = p.published_revision_id
         WHERE p.status = 'published'
           AND p.published_revision_id IS NOT NULL
           AND p.slug != 'home-modules'
         ORDER BY translation_group_id, p.locale`,
      )
      .all<{
        translation_group_id: string;
        locale: string;
        slug: string;
        updated_at: string;
        is_original: number;
      }>();
    const rows: Array<{
      translation_group_id: string;
      locale: Locale;
      slug: string;
      updated_at: string;
      is_original: boolean;
    }> = [];
    for (const row of results ?? []) {
      if (isLocale(row.locale)) {
        rows.push({
          translation_group_id: row.translation_group_id,
          locale: row.locale,
          slug: row.slug,
          updated_at: row.updated_at,
          is_original: Number(row.is_original) === 1,
        });
      }
    }
    return rows;
  }

  async updateSlug(pageId: string, desiredSlug: string): Promise<PageRecordDb | null> {
    const page = await this.getCurrentById(pageId);
    if (!page) return null;
    const requested = desiredSlug.trim();
    if (!requested || requested === page.slug) return page;
    const slug = await allocateUniqueSlug(this.db, 'pages', requested, page.locale);
    await this.db
      .prepare('UPDATE pages SET slug = ?, updated_at = ? WHERE id = ?')
      .bind(slug, isoNow(), pageId)
      .run();
    return this.getCurrentById(pageId);
  }

  async delete(pageId: string): Promise<boolean> {
    const result = await this.db.prepare('DELETE FROM pages WHERE id = ?').bind(pageId).run();
    return Number(result.meta.changes ?? 0) > 0;
  }

  async getPublishedById(id: string): Promise<PageRecordDb | null> {
    const row = await this.db
      .prepare(
        `SELECT ${PAGE_COLUMNS} ${PUBLISHED_JOIN}
         WHERE p.id = ? AND p.status = 'published' AND p.published_revision_id IS NOT NULL LIMIT 1`,
      )
      .bind(id)
      .first<PageJoinRow>();
    return row ? mapPage(row) : null;
  }

  async getPublishedBySlug(
    slug: string,
    locale: Locale = DEFAULT_LOCALE,
  ): Promise<PageRecordDb | null> {
    const row = await this.db
      .prepare(
        `SELECT ${PAGE_COLUMNS} ${PUBLISHED_JOIN}
         WHERE p.slug = ? AND p.locale = ? AND p.status = 'published' AND p.published_revision_id IS NOT NULL LIMIT 1`,
      )
      .bind(slug, locale)
      .first<PageJoinRow>();
    return row ? mapPage(row) : null;
  }

  /**
   * Published page lookup without a locale restriction, for public detail
   * fallback routing. Prefers the original page row, then the requested
   * locale, then the default locale, then any published match; drafts never
   * match.
   */
  async getPublishedBySlugAnyLocale(
    slug: string,
    preferredLocale: Locale = DEFAULT_LOCALE,
  ): Promise<PageRecordDb | null> {
    const row = await this.db
      .prepare(
        `SELECT ${PAGE_COLUMNS} ${PUBLISHED_JOIN}
         WHERE p.slug = ?
           AND p.status = 'published'
           AND p.published_revision_id IS NOT NULL
         ORDER BY CASE WHEN p.id = COALESCE(p.translation_group_id, p.id) THEN 0
                       WHEN p.locale = ? THEN 1 WHEN p.locale = ? THEN 2 ELSE 3 END,
                  p.updated_at DESC, p.id DESC
         LIMIT 1`,
      )
      .bind(slug, preferredLocale, DEFAULT_LOCALE)
      .first<PageJoinRow>();
    return row ? mapPage(row) : null;
  }

  /** Published translation lookup within one translation group. */
  async getPublishedByGroupAndLocale(
    translationGroupId: string,
    locale: Locale,
  ): Promise<PageRecordDb | null> {
    const row = await this.db
      .prepare(
        `SELECT ${PAGE_COLUMNS} ${PUBLISHED_JOIN}
         WHERE COALESCE(p.translation_group_id, p.id) = ?
           AND p.locale = ?
           AND p.status = 'published'
           AND p.published_revision_id IS NOT NULL
         LIMIT 1`,
      )
      .bind(translationGroupId, locale)
      .first<PageJoinRow>();
    return row ? mapPage(row) : null;
  }

  async countByStatus(): Promise<{
    total: number;
    published: number;
    draft: number;
    unpublishedChanges: number;
  }> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END), 0) AS published,
                COALESCE(SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END), 0) AS draft,
                COALESCE(SUM(CASE WHEN status = 'published'
                  AND (published_revision_id IS NULL OR published_revision_id != current_revision_id)
                  THEN 1 ELSE 0 END), 0) AS unpublished_changes
         FROM pages`,
      )
      .first<{
        total: number;
        published: number;
        draft: number;
        unpublished_changes: number;
      }>();
    return {
      total: Number(row?.total ?? 0),
      published: Number(row?.published ?? 0),
      draft: Number(row?.draft ?? 0),
      unpublishedChanges: Number(row?.unpublished_changes ?? 0),
    };
  }

  async listAll(limit = 100): Promise<
    Array<{
      id: string;
      title: string;
      slug: string;
      status: PageStatus;
      locale: Locale;
      translationGroupId: string | null;
      updatedAt: string;
    }>
  > {
    const { results } = await this.db
      .prepare(
        `SELECT p.id, r.title, p.slug, p.status, p.locale, p.translation_group_id, p.updated_at FROM pages p
         JOIN page_revisions r ON r.id = p.current_revision_id
         ORDER BY p.updated_at DESC LIMIT ?`,
      )
      .bind(Math.min(Math.max(limit, 1), 200))
      .all<{
        id: string;
        title: string;
        slug: string;
        status: PageStatus;
        locale: string;
        translation_group_id: string | null;
        updated_at: string;
      }>();
    return (results ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      slug: row.slug,
      status: row.status,
      locale: isLocale(row.locale) ? row.locale : DEFAULT_LOCALE,
      translationGroupId: row.translation_group_id ?? row.id,
      updatedAt: row.updated_at,
    }));
  }

  async createDraft(input: {
    authorId: string | null;
    title: string;
    slug?: string;
    locale?: Locale;
    schema: PageSchemaDocument;
  }): Promise<PageRecordDb> {
    const id = newId();
    const revisionId = newId();
    const now = isoNow();
    const locale = input.locale ?? DEFAULT_LOCALE;
    const slug = await allocateUniqueSlug(
      this.db,
      'pages',
      input.slug?.trim() ? input.slug : input.title,
      locale,
    );
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO pages (id, author_id, slug, status, current_revision_id, created_at, updated_at, locale, translation_group_id)
           VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
        )
        .bind(id, input.authorId, slug, revisionId, now, now, locale, id),
      this.db
        .prepare(
          `INSERT INTO page_revisions (id, page_id, version, title, schema_json, status, created_by, created_at)
           VALUES (?, ?, 1, ?, ?, 'draft', ?, ?)`,
        )
        .bind(revisionId, id, input.title, JSON.stringify(input.schema), input.authorId, now),
    ]);
    const page = await this.getCurrentById(id);
    if (!page) throw new Error('Failed to create page draft');
    return page;
  }

  async createDraftRevision(input: {
    pageId: string;
    title?: string;
    schema?: PageSchemaDocument;
    actorId: string | null;
  }): Promise<PageRecordDb | null> {
    const head = await this.db
      .prepare(
        `SELECT p.id, p.current_revision_id, r.status AS revision_status, r.title, r.schema_json
         FROM pages p JOIN page_revisions r ON r.id = p.current_revision_id WHERE p.id = ? LIMIT 1`,
      )
      .bind(input.pageId)
      .first<{
        id: string;
        current_revision_id: string;
        revision_status: 'draft' | 'published' | 'superseded';
        title: string;
        schema_json: string;
      }>();
    if (!head) return null;
    const versionRow = await this.db
      .prepare('SELECT COALESCE(MAX(version), 0) AS max_version FROM page_revisions WHERE page_id = ?')
      .bind(input.pageId)
      .first<{ max_version: number }>();
    const nextVersion = Number(versionRow?.max_version ?? 0) + 1;
    const revisionId = newId();
    const now = isoNow();
    const statements = [];
    if (head.revision_status === 'draft') {
      statements.push(
        this.db
          .prepare("UPDATE page_revisions SET status = 'superseded' WHERE id = ? AND status = 'draft'")
          .bind(head.current_revision_id),
      );
    }
    statements.push(
      this.db
        .prepare(
          `INSERT INTO page_revisions (id, page_id, version, title, schema_json, status, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, 'draft', ?, ?)`,
        )
        .bind(
          revisionId,
          input.pageId,
          nextVersion,
          input.title ?? head.title,
          input.schema ? JSON.stringify(input.schema) : head.schema_json,
          input.actorId,
          now,
        ),
    );
    statements.push(
      this.db
        .prepare('UPDATE pages SET current_revision_id = ?, updated_at = ? WHERE id = ?')
        .bind(revisionId, now, input.pageId),
    );
    await this.db.batch(statements);
    return this.getCurrentById(input.pageId);
  }

  async publish(pageId: string): Promise<PageRecordDb | null> {
    const page = await this.getCurrentById(pageId);
    if (!page) return null;
    if (page.status === 'published' && page.publishedRevisionId === page.currentRevisionId) {
      return page;
    }
    const now = isoNow();
    const statements = [];
    if (page.publishedRevisionId && page.publishedRevisionId !== page.currentRevisionId) {
      statements.push(
        this.db
          .prepare("UPDATE page_revisions SET status = 'superseded' WHERE id = ? AND status = 'published'")
          .bind(page.publishedRevisionId),
      );
    }
    statements.push(
      this.db
        .prepare("UPDATE page_revisions SET status = 'published' WHERE id = ?")
        .bind(page.currentRevisionId),
    );
    statements.push(
      this.db
        .prepare(
          `UPDATE pages SET status = 'published', published_revision_id = current_revision_id,
             published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ?`,
        )
        .bind(now, now, pageId),
    );
    await this.db.batch(statements);
    return this.getCurrentById(pageId);
  }

  async listRevisions(pageId: string): Promise<Array<{
    id: string;
    version: number;
    title: string;
    schema: PageSchemaDocument;
    status: string;
    createdAt: string;
  }>> {
    const { results } = await this.db
      .prepare('SELECT * FROM page_revisions WHERE page_id = ? ORDER BY version DESC')
      .bind(pageId)
      .all<{
        id: string;
        version: number;
        title: string;
        schema_json: string;
        status: string;
        created_at: string;
      }>();
    return (results ?? []).map((row) => ({
      id: row.id,
      version: row.version,
      title: row.title,
      schema: parseJson(row.schema_json, { version: 1, title: row.title, sections: [] }),
      status: row.status,
      createdAt: row.created_at,
    }));
  }
}
