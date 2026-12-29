import type {
  CategoryRecord,
  TagRecord,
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

  createCategory(input: { name: string; slug?: string; description?: string | null }): Promise<CategoryRecord> {
    return this.taxonomy.createCategory({
      name: input.name.trim(),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      description: input.description?.trim() || null,
    });
  }

  updateCategory(
    id: string,
    input: { name: string; slug?: string; description?: string | null },
  ): Promise<CategoryRecord | null> {
    return this.taxonomy.updateCategory(id, {
      name: input.name.trim(),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      description: input.description?.trim() || null,
    });
  }

  deleteCategory(id: string): Promise<boolean> {
    return this.taxonomy.deleteCategory(id);
  }

  createTag(input: { name: string; slug?: string }): Promise<TagRecord> {
    return this.taxonomy.createTag({
      name: input.name.trim(),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
    });
  }

  updateTag(id: string, input: { name: string; slug?: string }): Promise<TagRecord | null> {
    return this.taxonomy.updateTag(id, {
      name: input.name.trim(),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
    });
  }

  deleteTag(id: string): Promise<boolean> {
    return this.taxonomy.deleteTag(id);
  }
}
