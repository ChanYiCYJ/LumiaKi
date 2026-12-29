import { isLocale } from '@/i18n/config';
import type { AiTranslationInfo } from './types';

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

/**
 * Reads the AI translation marker written by `/api/posts/:id/translate`.
 * Rows carry the raw JSON text (or already-parsed value in tests).
 */
export function parseAiTranslation(value: unknown): AiTranslationInfo | null {
  let raw: unknown = value;
  if (typeof value === 'string') {
    try {
      raw = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const candidate = raw as Record<string, unknown>;
  if (!isLocale(candidate.sourceLocale)) return null;
  return {
    sourceLocale: candidate.sourceLocale,
    ...(typeof candidate.sourcePostId === 'string' ? { sourcePostId: candidate.sourcePostId } : {}),
    ...(typeof candidate.sourceRevisionId === 'string'
      ? { sourceRevisionId: candidate.sourceRevisionId }
      : {}),
    ...(typeof candidate.providerId === 'string' ? { providerId: candidate.providerId } : {}),
    ...(typeof candidate.modelId === 'string' ? { modelId: candidate.modelId } : {}),
    ...(typeof candidate.translatedAt === 'string'
      ? { translatedAt: candidate.translatedAt }
      : {}),
  };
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
