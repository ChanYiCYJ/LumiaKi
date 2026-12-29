import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

interface D1Meta {
  changes: number;
  last_row_id: number;
}

class TestStatement {
  private params: SQLInputValue[] = [];

  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
  ) {}

  bind(...params: unknown[]): this {
    this.params = params as SQLInputValue[];
    return this;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: true; meta: D1Meta }> {
    const statement = this.db.prepare(this.sql);
    return {
      results: statement.all(...this.params) as T[],
      success: true,
      meta: { changes: 0, last_row_id: 0 },
    };
  }

  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    return (column ? row[column] : row) as T;
  }

  async run(): Promise<{ success: true; meta: D1Meta }> {
    const result = this.db.prepare(this.sql).run(...this.params);
    return {
      success: true,
      meta: {
        changes: Number(result.changes ?? 0),
        last_row_id: Number(result.lastInsertRowid ?? 0),
      },
    };
  }
}

/**
 * A tiny D1-compatible facade over Node's in-memory SQLite. It is test-only:
 * production queries always run against the Cloudflare D1 binding.
 */
export class TestD1 {
  readonly database: DatabaseSync;

  constructor() {
    this.database = new DatabaseSync(':memory:');
    this.database.exec('PRAGMA foreign_keys = ON;');
    const migrationDir = new URL('../../migrations/', import.meta.url);
    const migrations = readdirSync(migrationDir)
      .filter((name) => name.endsWith('.sql'))
      .sort();
    for (const migration of migrations) {
      const sql = readFileSync(new URL(`../../migrations/${migration}`, import.meta.url), 'utf8');
      this.database.exec(sql);
    }
  }

  prepare(sql: string): TestStatement {
    return new TestStatement(this.database, sql);
  }

  /**
   * Minimal transactional batch facade for repositories that create a post plus
   * its first revision atomically. D1 executes batch statements transactionally.
   */
  async batch<T = unknown>(statements: TestStatement[]): Promise<Array<{ results: T[]; success: true; meta: D1Meta }>> {
    this.database.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) {
        await statement.run();
        results.push({ results: [] as T[], success: true as const, meta: { changes: 0, last_row_id: 0 } });
      }
      this.database.exec('COMMIT');
      return results;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }
}

export const NOW = '2026-08-01T00:00:00.000Z';

export function insertCategory(db: TestD1, id: string, slug: string, name: string, description = '') {
  db.database
    .prepare('INSERT INTO categories (id, slug, name, description, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, slug, name, description, '2026-01-01T00:00:00.000Z');
}

export function insertTag(db: TestD1, id: string, slug: string, name: string) {
  db.database
    .prepare('INSERT INTO tags (id, slug, name, created_at) VALUES (?, ?, ?, ?)')
    .run(id, slug, name, '2026-01-01T00:00:00.000Z');
}

interface InsertPostOptions {
  id: string;
  slug: string;
  title: string;
  excerpt?: string;
  summary?: string;
  categoryId?: string | null;
  tags?: string[];
  status?: 'draft' | 'published';
  revisionStatus?: 'draft' | 'published' | 'superseded';
  publishedAt?: string | null;
  featured?: boolean;
  commentsEnabled?: boolean;
  bodyText?: string;
  contentText?: string;
  readingMinutes?: number;
  coverImage?: string;
  currentRevisionIsDraft?: boolean;
  locale?: 'zh-CN' | 'en' | 'ja';
  translationGroupId?: string;
  aiTranslation?: Record<string, unknown>;
}

export function insertPost(db: TestD1, options: InsertPostOptions) {
  const content = {
    root: {
      type: 'root',
      direction: 'ltr',
      format: '',
      indent: 0,
      version: 1,
      children: [
        {
          type: 'paragraph',
          direction: 'ltr',
          format: '',
          indent: 0,
          version: 1,
          children: [
            {
              type: 'text',
              text: options.contentText ?? '正文内容',
              format: 0,
              detail: 0,
              mode: 'normal',
              style: '',
              version: 1,
            },
          ],
        },
      ],
    },
  };
  const status = options.status ?? 'published';
  const publishedAt = options.publishedAt === undefined ? NOW : options.publishedAt;
  const revisionStatus = options.revisionStatus ?? (status === 'published' ? 'published' : 'draft');
  const hasPublishedPointer = status === 'published' && options.revisionStatus !== undefined
    ? true
    : status === 'published';
  const publishedRevisionId = hasPublishedPointer ? `${options.id}-rev-1` : null;
  const currentRevisionId = options.currentRevisionIsDraft ? `${options.id}-rev-2` : `${options.id}-rev-1`;

  db.database
    .prepare(
      `INSERT INTO posts (
        id, author_id, slug, status, category_id, current_revision_id, published_revision_id,
        created_at, updated_at, published_at, locale, translation_group_id
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      options.id,
      options.slug,
      status,
      options.categoryId ?? null,
      currentRevisionId,
      publishedRevisionId,
      '2026-01-01T00:00:00.000Z',
      NOW,
      publishedAt,
      options.locale ?? 'zh-CN',
      options.translationGroupId ?? options.id,
    );

  const lexicalJson = JSON.stringify(content);
  const markdown = options.bodyText ?? options.summary ?? '正文内容';
  const metadata = JSON.stringify({
    excerpt: options.excerpt ?? options.summary ?? '',
    category: options.categoryId ?? undefined,
    tags: options.tags ?? [],
    coverImage: options.coverImage,
    readingMinutes: options.readingMinutes ?? 3,
    featured: options.featured ?? false,
    ...(options.commentsEnabled !== undefined ? { commentsEnabled: options.commentsEnabled } : {}),
    ...(options.aiTranslation ? { aiTranslation: options.aiTranslation } : {}),
  });
  db.database
    .prepare(
      `INSERT INTO post_revisions (
        id, post_id, version, title, lexical_state_json, litexml, markdown, metadata_json,
        status, created_by, created_at
      ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    )
    .run(
      `${options.id}-rev-1`,
      options.id,
      options.title,
      lexicalJson,
      `<p>${options.contentText ?? '正文内容'}</p>`,
      markdown,
      metadata,
      revisionStatus,
      '2026-01-01T00:00:00.000Z',
    );

  if (options.currentRevisionIsDraft) {
    db.database
      .prepare(
        `INSERT INTO post_revisions (
          id, post_id, version, title, lexical_state_json, litexml, markdown, metadata_json,
          status, created_by, created_at
        ) VALUES (?, ?, 2, ?, ?, ?, ?, ?, 'draft', NULL, ?)`,
      )
      .run(
        `${options.id}-rev-2`,
        options.id,
        `${options.title}（草稿）`,
        lexicalJson,
        '<p>draft</p>',
        '草稿正文',
        metadata,
        '2026-07-01T00:00:00.000Z',
      );
  }

  for (const tagId of options.tags ?? []) {
    db.database
      .prepare('INSERT INTO post_tags (post_id, tag_id, created_at) VALUES (?, ?, ?)')
      .run(options.id, tagId, '2026-01-01T00:00:00.000Z');
  }
}
