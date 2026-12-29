import type { Db } from './repository';
import { allocateUniqueSlug, isoNow, newId, parseJson } from './repository';
import type { PageSchemaDocument } from '@/ai/types/tool';

export type PageStatus = 'draft' | 'published';

export interface PageRecordDb {
  id: string;
  authorId: string | null;
  slug: string;
  status: PageStatus;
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
  p.id, p.author_id, p.slug, p.status, p.current_revision_id, p.published_revision_id,
  p.created_at, p.updated_at, p.published_at,
  r.id AS revision_id, r.version, r.title, r.schema_json, r.status AS revision_status`;

function mapPage(row: PageJoinRow): PageRecordDb {
  return {
    id: row.id,
    authorId: row.author_id,
    slug: row.slug,
    status: row.status,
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

export class PageRepository {
  constructor(private readonly db: Db) {}

  async getCurrentById(id: string): Promise<PageRecordDb | null> {
    const row = await this.db
      .prepare(`SELECT ${PAGE_COLUMNS} ${CURRENT_JOIN} WHERE p.id = ? LIMIT 1`)
      .bind(id)
      .first<PageJoinRow>();
    return row ? mapPage(row) : null;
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

  async getPublishedBySlug(slug: string): Promise<PageRecordDb | null> {
    const row = await this.db
      .prepare(
        `SELECT ${PAGE_COLUMNS} ${PUBLISHED_JOIN}
         WHERE p.slug = ? AND p.status = 'published' AND p.published_revision_id IS NOT NULL LIMIT 1`,
      )
      .bind(slug)
      .first<PageJoinRow>();
    return row ? mapPage(row) : null;
  }

  async listAll(limit = 100): Promise<Array<{ id: string; title: string; slug: string; status: PageStatus; updatedAt: string }>> {
    const { results } = await this.db
      .prepare(
        `SELECT p.id, r.title, p.slug, p.status, p.updated_at FROM pages p
         JOIN page_revisions r ON r.id = p.current_revision_id
         ORDER BY p.updated_at DESC LIMIT ?`,
      )
      .bind(Math.min(Math.max(limit, 1), 200))
      .all<{ id: string; title: string; slug: string; status: PageStatus; updated_at: string }>();
    return (results ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      slug: row.slug,
      status: row.status,
      updatedAt: row.updated_at,
    }));
  }

  async createDraft(input: {
    authorId: string | null;
    title: string;
    slug?: string;
    schema: PageSchemaDocument;
  }): Promise<PageRecordDb> {
    const id = newId();
    const revisionId = newId();
    const now = isoNow();
    const slug = await allocateUniqueSlug(
      this.db,
      'pages',
      input.slug?.trim() ? input.slug : input.title,
    );
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO pages (id, author_id, slug, status, current_revision_id, created_at, updated_at)
           VALUES (?, ?, ?, 'draft', ?, ?, ?)`,
        )
        .bind(id, input.authorId, slug, revisionId, now, now),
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
