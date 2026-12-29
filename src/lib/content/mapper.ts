export interface MappedPostRow {
  id: string;
  slug: string;
  title: string;
  summary: string;
  cover_image: string | null;
  cover_alt: string | null;
  author_name: string;
  featured: number | boolean;
  reading_minutes: number;
  published_at: string;
  updated_at: string;
  category_id: string | null;
  category_name: string | null;
  category_slug: string | null;
  tags_json: string | null;
}

export interface TagJson {
  id: string;
  name: string;
  slug: string;
}

export function parseTags(tagsJson: string | null | undefined): TagJson[] {
  if (!tagsJson) return [];
  try {
    const parsed: unknown = JSON.parse(tagsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((tag): tag is TagJson => {
        if (typeof tag !== 'object' || tag === null) return false;
        const candidate = tag as Record<string, unknown>;
        return (
          typeof candidate.id === 'string' &&
          typeof candidate.name === 'string' &&
          typeof candidate.slug === 'string'
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  } catch {
    return [];
  }
}

export function toPostSummary(row: MappedPostRow) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    coverImage: row.cover_image ?? null,
    coverAlt: row.cover_alt ?? null,
    authorName: row.author_name,
    featured: Boolean(row.featured),
    readingMinutes: Math.max(1, Number(row.reading_minutes) || 1),
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
    category:
      row.category_id && row.category_name && row.category_slug
        ? {
            id: row.category_id,
            name: row.category_name,
            slug: row.category_slug,
          }
        : null,
    tags: parseTags(row.tags_json),
  };
}
