import type { Db } from './repository';
import { isoNow, newId, slugify } from './repository';

export type TaxonomyLocale = 'en' | 'ja';

export interface CategoryTranslationInput {
  name?: string;
  description?: string | null;
}

export interface TagTranslationInput {
  name?: string;
}

export type CategoryTranslationsInput = Partial<Record<TaxonomyLocale, CategoryTranslationInput | null>>;
export type TagTranslationsInput = Partial<Record<TaxonomyLocale, TagTranslationInput | null>>;

export interface CategoryTranslationRecord {
  name: string;
  description: string | null;
}

export interface TagTranslationRecord {
  name: string;
}

export type CategoryRecord = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  createdAt: string;
  postCount: number;
  translations: Partial<Record<TaxonomyLocale, CategoryTranslationRecord>>;
};

export type TagRecord = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  postCount: number;
  translations: Partial<Record<TaxonomyLocale, TagTranslationRecord>>;
};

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

interface CategoryTranslationRow {
  category_id: string;
  locale: string;
  name: string;
  description: string | null;
}

interface TagTranslationRow {
  tag_id: string;
  locale: string;
  name: string;
}

type TaxonomyTable = 'categories' | 'tags';

function isTaxonomyLocale(value: string): value is TaxonomyLocale {
  return value === 'en' || value === 'ja';
}

function mapCategory(
  row: CategoryRow,
  translations: Partial<Record<TaxonomyLocale, CategoryTranslationRecord>> = {},
): CategoryRecord {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description ?? null,
    createdAt: row.created_at,
    postCount: Number(row.post_count ?? 0),
    translations,
  };
}

function mapTag(
  row: TagRow,
  translations: Partial<Record<TaxonomyLocale, TagTranslationRecord>> = {},
): TagRecord {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: row.created_at,
    postCount: Number(row.post_count ?? 0),
    translations,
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
 * continue to read the same categories/tags/post_tags tables, joined with the
 * per-locale translation tables on `post.locale`.
 */
export class TaxonomyRepository {
  constructor(private readonly db: Db) {}

  private async allCategoryTranslations(): Promise<Map<string, Partial<Record<TaxonomyLocale, CategoryTranslationRecord>>>> {
    const map = new Map<string, Partial<Record<TaxonomyLocale, CategoryTranslationRecord>>>();
    try {
      const { results } = await this.db
        .prepare('SELECT category_id, locale, name, description FROM category_translations')
        .all<CategoryTranslationRow>();
      for (const row of results ?? []) {
        if (!isTaxonomyLocale(row.locale)) continue;
        const entry = map.get(row.category_id) ?? {};
        entry[row.locale] = { name: row.name, description: row.description ?? null };
        map.set(row.category_id, entry);
      }
    } catch {
      // Migration not applied yet in some isolated unit tests; fall back to no translations.
    }
    return map;
  }

  private async allTagTranslations(): Promise<Map<string, Partial<Record<TaxonomyLocale, TagTranslationRecord>>>> {
    const map = new Map<string, Partial<Record<TaxonomyLocale, TagTranslationRecord>>>();
    try {
      const { results } = await this.db
        .prepare('SELECT tag_id, locale, name FROM tag_translations')
        .all<TagTranslationRow>();
      for (const row of results ?? []) {
        if (!isTaxonomyLocale(row.locale)) continue;
        const entry = map.get(row.tag_id) ?? {};
        entry[row.locale] = { name: row.name };
        map.set(row.tag_id, entry);
      }
    } catch {
      // Migration not applied yet in some isolated unit tests; fall back to no translations.
    }
    return map;
  }

  private async saveCategoryTranslations(id: string, input: CategoryTranslationsInput): Promise<void> {
    const now = isoNow();
    for (const locale of ['en', 'ja'] as const) {
      if (!(locale in input)) continue;
      const entry = input[locale];
      if (entry === null) {
        await this.db
          .prepare('DELETE FROM category_translations WHERE category_id = ? AND locale = ?')
          .bind(id, locale)
          .run();
        continue;
      }
      if (!entry) continue;
      const existing = await this.db
        .prepare('SELECT name, description FROM category_translations WHERE category_id = ? AND locale = ? LIMIT 1')
        .bind(id, locale)
        .first<{ name: string; description: string | null }>();
      const name = entry.name !== undefined ? entry.name.trim() : (existing?.name ?? '');
      const description =
        entry.description !== undefined
          ? entry.description?.trim() || null
          : (existing?.description ?? null);
      if (!name && description === null) {
        await this.db
          .prepare('DELETE FROM category_translations WHERE category_id = ? AND locale = ?')
          .bind(id, locale)
          .run();
        continue;
      }
      await this.db
        .prepare(
          `INSERT INTO category_translations (category_id, locale, name, description, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(category_id, locale) DO UPDATE SET
             name = excluded.name,
             description = excluded.description,
             updated_at = excluded.updated_at`,
        )
        .bind(id, locale, name, description, now)
        .run();
    }
  }

  private async saveTagTranslations(id: string, input: TagTranslationsInput): Promise<void> {
    const now = isoNow();
    for (const locale of ['en', 'ja'] as const) {
      if (!(locale in input)) continue;
      const entry = input[locale];
      if (entry === null) {
        await this.db
          .prepare('DELETE FROM tag_translations WHERE tag_id = ? AND locale = ?')
          .bind(id, locale)
          .run();
        continue;
      }
      if (!entry) continue;
      const existing = await this.db
        .prepare('SELECT name FROM tag_translations WHERE tag_id = ? AND locale = ? LIMIT 1')
        .bind(id, locale)
        .first<{ name: string }>();
      const name = entry.name !== undefined ? entry.name.trim() : (existing?.name ?? '');
      if (!name) {
        await this.db
          .prepare('DELETE FROM tag_translations WHERE tag_id = ? AND locale = ?')
          .bind(id, locale)
          .run();
        continue;
      }
      await this.db
        .prepare(
          `INSERT INTO tag_translations (tag_id, locale, name, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(tag_id, locale) DO UPDATE SET
             name = excluded.name,
             updated_at = excluded.updated_at`,
        )
        .bind(id, locale, name, now)
        .run();
    }
  }

  async listCategories(): Promise<CategoryRecord[]> {
    const [result, translations] = await Promise.all([
      this.db
        .prepare(
          `SELECT c.id, c.name, c.slug, c.description, c.created_at,
                  (SELECT COUNT(*) FROM posts p WHERE p.category_id = c.id) AS post_count
           FROM categories c
           ORDER BY c.name COLLATE NOCASE, c.id`,
        )
        .all<CategoryRow>(),
      this.allCategoryTranslations(),
    ]);
    return (result.results ?? []).map((row) => mapCategory(row, translations.get(row.id) ?? {}));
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
    if (!row) return null;
    const map = await this.allCategoryTranslations();
    return mapCategory(row, map.get(id) ?? {});
  }

  async createCategory(input: {
    name: string;
    slug?: string;
    description?: string | null;
    translations?: CategoryTranslationsInput;
  }): Promise<CategoryRecord> {
    const id = newId();
    const slug = await uniqueTaxonomySlug(this.db, 'categories', input.slug?.trim() || input.name, 'category');
    await this.db
      .prepare(
        'INSERT INTO categories (id, name, slug, description, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(id, input.name, slug, input.description?.trim() || null, isoNow())
      .run();
    if (input.translations) {
      await this.saveCategoryTranslations(id, input.translations);
    }
    const record = await this.getCategoryById(id);
    if (!record) throw new Error('Failed to create category');
    return record;
  }

  async updateCategory(
    id: string,
    input: {
      name: string;
      slug?: string;
      description?: string | null;
      translations?: CategoryTranslationsInput;
    },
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
    if (input.translations) {
      await this.saveCategoryTranslations(id, input.translations);
    }
    return this.getCategoryById(id);
  }

  async deleteCategory(id: string): Promise<boolean> {
    const existing = await this.getCategoryById(id);
    if (!existing) return false;
    await this.db.batch([
      this.db.prepare('UPDATE posts SET category_id = NULL WHERE category_id = ?').bind(id),
      this.db.prepare('DELETE FROM category_translations WHERE category_id = ?').bind(id),
      this.db.prepare('DELETE FROM categories WHERE id = ?').bind(id),
    ]);
    return true;
  }

  async listTags(): Promise<TagRecord[]> {
    const [result, translations] = await Promise.all([
      this.db
        .prepare(
          `SELECT t.id, t.name, t.slug, t.created_at,
                  (SELECT COUNT(*) FROM post_tags pt WHERE pt.tag_id = t.id) AS post_count
           FROM tags t
           ORDER BY t.name COLLATE NOCASE, t.id`,
        )
        .all<TagRow>(),
      this.allTagTranslations(),
    ]);
    return (result.results ?? []).map((row) => mapTag(row, translations.get(row.id) ?? {}));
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
    if (!row) return null;
    const map = await this.allTagTranslations();
    return mapTag(row, map.get(id) ?? {});
  }

  async createTag(input: {
    name: string;
    slug?: string;
    translations?: TagTranslationsInput;
  }): Promise<TagRecord> {
    const id = newId();
    const slug = await uniqueTaxonomySlug(this.db, 'tags', input.slug?.trim() || input.name, 'tag');
    await this.db
      .prepare('INSERT INTO tags (id, name, slug, created_at) VALUES (?, ?, ?, ?)')
      .bind(id, input.name, slug, isoNow())
      .run();
    if (input.translations) {
      await this.saveTagTranslations(id, input.translations);
    }
    const record = await this.getTagById(id);
    if (!record) throw new Error('Failed to create tag');
    return record;
  }

  async updateTag(
    id: string,
    input: { name: string; slug?: string; translations?: TagTranslationsInput },
  ): Promise<TagRecord | null> {
    const existing = await this.getTagById(id);
    if (!existing) return null;
    const slug =
      input.slug === undefined || input.slug.trim() === ''
        ? input.slug === ''
          ? await uniqueTaxonomySlug(this.db, 'tags', input.name, 'tag', id)
          : existing.slug
        : await uniqueTaxonomySlug(this.db, 'tags', input.slug, 'tag', id);
    await this.db.prepare('UPDATE tags SET name = ?, slug = ? WHERE id = ?').bind(input.name, slug, id).run();
    if (input.translations) {
      await this.saveTagTranslations(id, input.translations);
    }
    return this.getTagById(id);
  }

  async deleteTag(id: string): Promise<boolean> {
    const existing = await this.getTagById(id);
    if (!existing) return false;
    await this.db.batch([
      this.db.prepare('DELETE FROM post_tags WHERE tag_id = ?').bind(id),
      this.db.prepare('DELETE FROM tag_translations WHERE tag_id = ?').bind(id),
      this.db.prepare('DELETE FROM tags WHERE id = ?').bind(id),
    ]);
    return true;
  }
}
