import type {
  CategoryRecord,
  CategoryTranslationsInput,
  TagRecord,
  TagTranslationsInput,
  TaxonomyRepository,
} from '../db/taxonomy-repository';
import type { TaxonomyServicePort } from '@/ai/types/tool';

/**
 * Thin service boundary for admin taxonomy writes. Validation and audit stay
 * in the API route; persistence stays in TaxonomyRepository.
 */
export class TaxonomyService implements TaxonomyServicePort {
  constructor(private readonly taxonomy: TaxonomyRepository) {}

  listCategories(): Promise<CategoryRecord[]> {
    return this.taxonomy.listCategories();
  }

  listTags(): Promise<TagRecord[]> {
    return this.taxonomy.listTags();
  }

  getCategoryById(id: string): Promise<CategoryRecord | null> {
    return this.taxonomy.getCategoryById(id);
  }

  getTagById(id: string): Promise<TagRecord | null> {
    return this.taxonomy.getTagById(id);
  }

  createCategory(input: {
    name: string;
    slug?: string;
    description?: string | null;
    translations?: CategoryTranslationsInput;
  }): Promise<CategoryRecord> {
    return this.taxonomy.createCategory({
      name: input.name.trim(),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      description: input.description?.trim() || null,
      ...(input.translations !== undefined ? { translations: input.translations } : {}),
    });
  }

  async updateCategory(
    id: string,
    input: {
      name?: string;
      slug?: string;
      description?: string | null;
      translations?: CategoryTranslationsInput;
    },
  ): Promise<CategoryRecord | null> {
    const existing = await this.taxonomy.getCategoryById(id);
    if (!existing) return null;
    return this.taxonomy.updateCategory(id, {
      name: (input.name ?? existing.name).trim(),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      description:
        input.description !== undefined
          ? input.description?.trim() || null
          : existing.description,
      ...(input.translations !== undefined ? { translations: input.translations } : {}),
    });
  }

  deleteCategory(id: string): Promise<boolean> {
    return this.taxonomy.deleteCategory(id);
  }

  createTag(input: { name: string; slug?: string; translations?: TagTranslationsInput }): Promise<TagRecord> {
    return this.taxonomy.createTag({
      name: input.name.trim(),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      ...(input.translations !== undefined ? { translations: input.translations } : {}),
    });
  }

  async updateTag(
    id: string,
    input: { name?: string; slug?: string; translations?: TagTranslationsInput },
  ): Promise<TagRecord | null> {
    const existing = await this.taxonomy.getTagById(id);
    if (!existing) return null;
    return this.taxonomy.updateTag(id, {
      name: (input.name ?? existing.name).trim(),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      ...(input.translations !== undefined ? { translations: input.translations } : {}),
    });
  }

  deleteTag(id: string): Promise<boolean> {
    return this.taxonomy.deleteTag(id);
  }
}
