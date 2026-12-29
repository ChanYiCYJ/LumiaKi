import type { Db } from './repository';
import { isoNow, newId, slugify } from './repository';

export interface CategoryRecord {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  createdAt: string;
  postCount: number;
}

export interface TagRecord {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  postCount: number;
}

interface CategoryRow {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  created_at: string;
  post_count: number;
}

interface TagRow {
  id: string;
  name: string;
  slug: string;
  created_at: string;
  post_count: number;
}

type TaxonomyTable = 'categories' | 'tags';

function mapCategory(row: CategoryRow): CategoryRecord {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description ?? null,
    createdAt: row.created_at,
    postCount: Number(row.post_count ?? 0),
  };
}

function mapTag(row: TagRow): TagRecord {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: row.created_at,
    postCount: Number(row.post_count ?? 0),
  };
}

async function uniqueTaxonomySlug(
  db: Db,
  table: TaxonomyTable,
  desired: string,
  fallback: 'category' | 'tag',
  excludeId?: string,
): Promise<string> {
  const base = slugify(desired, fallback);
  let candidate = base;
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const row = await db
      .prepare(`SELECT id FROM ${table} WHERE slug = ? LIMIT 1`)
      .bind(candidate)
      .first<{ id: string }>();
    if (!row || row.id === excludeId) return candidate;
    candidate = `${base}-${suffix}`;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/**
 * Taxonomy CRUD used by the admin workspace. Category deletion keeps posts but
 * clears their category; tag deletion removes only tag links. Public queries
 * continue to read the same categories/tags/post_tags tables.
 */
export class TaxonomyRepository {
  constructor(private readonly db: Db) {}

  async listCategories(): Promise<CategoryRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT c.id, c.name, c.slug, c.description, c.created_at,
                (SELECT COUNT(*) FROM posts p WHERE p.category_id = c.id) AS post_count
         FROM categories c
         ORDER BY c.name COLLATE NOCASE, c.id`,
      )
      .all<CategoryRow>();
    return (results ?? []).map(mapCategory);
  }

  async getCategoryById(id: string): Promise<CategoryRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT c.id, c.name, c.slug, c.description, c.created_at,
                (SELECT COUNT(*) FROM posts p WHERE p.category_id = c.id) AS post_count
         FROM categories c WHERE c.id = ? LIMIT 1`,
      )
      .bind(id)
      .first<CategoryRow>();
    return row ? mapCategory(row) : null;
  }

  async createCategory(input: { name: string; slug?: string; description?: string | null }): Promise<CategoryRecord> {
    const id = newId();
    const slug = await uniqueTaxonomySlug(this.db, 'categories', input.slug?.trim() || input.name, 'category');
    await this.db
      .prepare(
        'INSERT INTO categories (id, name, slug, description, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(id, input.name, slug, input.description?.trim() || null, isoNow())
      .run();
    const record = await this.getCategoryById(id);
    if (!record) throw new Error('Failed to create category');
    return record;
  }

  async updateCategory(
    id: string,
    input: { name: string; slug?: string; description?: string | null },
  ): Promise<CategoryRecord | null> {
    const existing = await this.getCategoryById(id);
    if (!existing) return null;
    const slug =
      input.slug === undefined || input.slug.trim() === ''
        ? input.slug === ''
          ? await uniqueTaxonomySlug(this.db, 'categories', input.name, 'category', id)
          : existing.slug
        : await uniqueTaxonomySlug(this.db, 'categories', input.slug, 'category', id);
    await this.db
      .prepare('UPDATE categories SET name = ?, slug = ?, description = ? WHERE id = ?')
      .bind(input.name, slug, input.description?.trim() || null, id)
      .run();
    return this.getCategoryById(id);
  }

  async deleteCategory(id: string): Promise<boolean> {
    const existing = await this.getCategoryById(id);
    if (!existing) return false;
    await this.db.batch([
      this.db.prepare('UPDATE posts SET category_id = NULL WHERE category_id = ?').bind(id),
      this.db.prepare('DELETE FROM categories WHERE id = ?').bind(id),
    ]);
    return true;
  }

  async listTags(): Promise<TagRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT t.id, t.name, t.slug, t.created_at,
                (SELECT COUNT(*) FROM post_tags pt WHERE pt.tag_id = t.id) AS post_count
         FROM tags t
         ORDER BY t.name COLLATE NOCASE, t.id`,
      )
      .all<TagRow>();
    return (results ?? []).map(mapTag);
  }

  async getTagById(id: string): Promise<TagRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT t.id, t.name, t.slug, t.created_at,
                (SELECT COUNT(*) FROM post_tags pt WHERE pt.tag_id = t.id) AS post_count
         FROM tags t WHERE t.id = ? LIMIT 1`,
      )
      .bind(id)
      .first<TagRow>();
    return row ? mapTag(row) : null;
  }

  async createTag(input: { name: string; slug?: string }): Promise<TagRecord> {
    const id = newId();
    const slug = await uniqueTaxonomySlug(this.db, 'tags', input.slug?.trim() || input.name, 'tag');
    await this.db
      .prepare('INSERT INTO tags (id, name, slug, created_at) VALUES (?, ?, ?, ?)')
      .bind(id, input.name, slug, isoNow())
      .run();
    const record = await this.getTagById(id);
    if (!record) throw new Error('Failed to create tag');
    return record;
  }

  async updateTag(id: string, input: { name: string; slug?: string }): Promise<TagRecord | null> {
    const existing = await this.getTagById(id);
    if (!existing) return null;
    const slug =
      input.slug === undefined || input.slug.trim() === ''
        ? input.slug === ''
          ? await uniqueTaxonomySlug(this.db, 'tags', input.name, 'tag', id)
          : existing.slug
        : await uniqueTaxonomySlug(this.db, 'tags', input.slug, 'tag', id);
    await this.db.prepare('UPDATE tags SET name = ?, slug = ? WHERE id = ?').bind(input.name, slug, id).run();
    return this.getTagById(id);
  }

  async deleteTag(id: string): Promise<boolean> {
    const existing = await this.getTagById(id);
    if (!existing) return false;
    await this.db.batch([
      this.db.prepare('DELETE FROM post_tags WHERE tag_id = ?').bind(id),
      this.db.prepare('DELETE FROM tags WHERE id = ?').bind(id),
    ]);
    return true;
  }
}
