import type { Db } from './repository';
import { allocateUniqueSlug, isoNow, newId, parseJson, slugify, toJson } from './repository';
import type { PostSummary } from '@/ai/types/tool';

export type PostStatus = 'draft' | 'published';

export interface PostRecord {
  id: string;
  authorId: string | null;
  slug: string;
  status: PostStatus;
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
  excerpt: string | null;
  updatedAt: string;
  publishedAt: string | null;
  category: { id: string; name: string; slug: string } | null;
}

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
  p.id, p.author_id, p.slug, p.status, p.category_id, p.current_revision_id, p.published_revision_id,
  p.created_at, p.updated_at, p.published_at,
  r.id AS revision_id, r.version, r.title, r.lexical_state_json, r.litexml, r.markdown,
  r.metadata_json, r.status AS revision_status`;

function mapPost(row: PostJoinRow): PostRecord {
  return {
    id: row.id,
    authorId: row.author_id,
    slug: row.slug,
    status: row.status,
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

  async getPublishedBySlug(slug: string): Promise<PostRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT ${POST_COLUMNS} ${PUBLISHED_JOIN}
         WHERE p.slug = ? AND p.status = 'published' AND p.published_revision_id IS NOT NULL LIMIT 1`,
      )
      .bind(slug)
      .first<PostJoinRow>();
    return row ? mapPost(row) : null;
  }

  async listPublished(limit = 50): Promise<PostSummary[]> {
    const { results } = await this.db
      .prepare(
        `SELECT p.id, r.title, p.slug, p.status, r.metadata_json, p.updated_at, p.published_at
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
      ? `SELECT p.id, r.title, p.slug, p.status, r.metadata_json, p.updated_at, p.published_at
         FROM posts p JOIN post_revisions r ON r.id = p.current_revision_id
         WHERE p.status = ? ORDER BY p.updated_at DESC LIMIT ?`
      : `SELECT p.id, r.title, p.slug, p.status, r.metadata_json, p.updated_at, p.published_at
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
        `SELECT p.id, r.title, p.slug, p.status, r.metadata_json, p.updated_at, p.published_at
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
    page?: number;
    pageSize?: number;
  }): Promise<AdminPostListResult> {
    const query = input.query?.trim() || null;
    const pattern = query ? `%${query.replace(/[\\%_]/g, '\\$&')}%` : null;
    const status = input.status ?? null;
    const categorySlug = input.categorySlug?.trim() || null;
    const pageSize = Math.min(Math.max(input.pageSize ?? 20, 1), 100);
    const requestedPage = Math.max(input.page ?? 1, 1);
    const joins = `FROM posts p
      LEFT JOIN post_revisions r ON r.id = p.current_revision_id
      LEFT JOIN categories c ON c.id = p.category_id`;
    const where = `WHERE (? IS NULL OR p.status = ?)
      AND (? IS NULL OR c.slug = ?)
      AND (
        ? IS NULL
        OR r.title LIKE ? ESCAPE '\\'
        OR r.markdown LIKE ? ESCAPE '\\'
        OR r.litexml LIKE ? ESCAPE '\\'
      )`;
    const bindings = [status, status, categorySlug, categorySlug, pattern, pattern, pattern, pattern] as const;

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS total ${joins} ${where}`)
      .bind(...bindings)
      .first<{ total: number }>();
    const total = Number(countRow?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, totalPages);

    const { results } = await this.db
      .prepare(
        `SELECT p.id, r.title, p.slug, p.status, r.metadata_json, p.updated_at, p.published_at,
                c.id AS category_id, c.name AS category_name, c.slug AS category_slug
         ${joins} ${where}
         ORDER BY p.updated_at DESC, p.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...bindings, pageSize, (page - 1) * pageSize)
      .all<AdminPostRow>();

    const items: AdminPostSummary[] = (results ?? []).map((row) => {
      const metadata = parseJson<Record<string, unknown>>(row.metadata_json, {});
      return {
        id: row.id,
        title: row.title ?? '',
        slug: row.slug,
        status: row.status,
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

  async createDraft(input: {
    authorId: string | null;
    title: string;
    slug?: string;
    lexicalState: unknown;
    litexml: string;
    markdown: string;
    metadata: Record<string, unknown>;
  }): Promise<PostRecord> {
    const id = newId();
    const revisionId = newId();
    const now = isoNow();
    const slug = await allocateUniqueSlug(
      this.db,
      'posts',
      input.slug?.trim() ? input.slug : input.title,
    );
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO posts
            (id, author_id, slug, status, current_revision_id, created_at, updated_at)
           VALUES (?, ?, ?, 'draft', ?, ?, ?)`,
        )
        .bind(id, input.authorId, slug, revisionId, now, now),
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
        `SELECT c.id, c.name, c.slug FROM posts p
         LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?`,
      )
      .bind(postId)
      .first<{ id: string | null; name: string | null; slug: string | null }>();
    const { results } = await this.db
      .prepare(
        `SELECT t.id, t.name, t.slug FROM post_tags pt
         JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = ? ORDER BY t.name`,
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
    if (input.category !== undefined) {
      if (input.category === null || input.category.trim() === '') {
        await this.db.prepare('UPDATE posts SET category_id = NULL WHERE id = ?').bind(postId).run();
      } else {
        const name = input.category.trim().slice(0, 80);
        const slug = slugify(name, 'category');
        await this.db
          .prepare(
            'INSERT OR IGNORE INTO categories (id, name, slug, description, created_at) VALUES (?, ?, ?, NULL, ?)',
          )
          .bind(newId(), name, slug, now)
          .run();
        const category = await this.db
          .prepare('SELECT id FROM categories WHERE slug = ? LIMIT 1')
          .bind(slug)
          .first<{ id: string }>();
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
        await this.db
          .prepare('INSERT OR IGNORE INTO tags (id, name, slug, created_at) VALUES (?, ?, ?, ?)')
          .bind(newId(), name, slug, now)
          .run();
        const tag = await this.db
          .prepare('SELECT id FROM tags WHERE slug = ? LIMIT 1')
          .bind(slug)
          .first<{ id: string }>();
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
}
