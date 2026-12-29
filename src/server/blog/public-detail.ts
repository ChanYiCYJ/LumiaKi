import {
  buildToc,
  estimateReadingMinutes,
  extractPlainText,
  isEditorState,
} from '@/lib/content/lexical';
import { toPostSummary, parseAiTranslation } from '@/lib/content/mapper';
import type { ArticleDetail } from '@/lib/content/types';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/config';
import {
  getPublishedPostByGroupAndLocale,
  getPublishedPostBySlug,
  getPublishedPostBySlugAnyLocale,
  getPublishedTranslationsForPost,
  type PublishedPostRow,
} from './repository';

export class InvalidArticleContentError extends Error {
  constructor(slug: string) {
    super(`Article "${slug}" contains an unsupported or invalid Lexical document.`);
    this.name = 'InvalidArticleContentError';
  }
}

export function articleDetailFromRow(row: PublishedPostRow, slug: string): ArticleDetail {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.content_json);
  } catch {
    throw new InvalidArticleContentError(slug);
  }
  if (!isEditorState(parsed)) throw new InvalidArticleContentError(slug);

  const summary = toPostSummary(row);
  const plainText = extractPlainText(parsed);
  return {
    ...summary,
    readingMinutes: Math.max(summary.readingMinutes, estimateReadingMinutes(plainText)),
    content: parsed,
    toc: buildToc(parsed),
    aiTranslation: parseAiTranslation(row.ai_translation_json),
  };
}

export interface ResolvedArticle {
  article: ArticleDetail;
  /** Locale of the rendered content (requested locale, or source on fallback). */
  contentLocale: Locale;
  /** True when the requested locale has no published translation. */
  fallback: boolean;
  /** When set, the requested locale has a published translation under another slug. */
  redirectSlug: string | null;
  translations: Array<{ locale: Locale; slug: string; updatedAt: string }>;
}

async function safePublishedTranslations(
  db: D1Database,
  postId: string,
  now: string,
): Promise<Array<{ locale: Locale; slug: string; updatedAt: string }>> {
  try {
    return await getPublishedTranslationsForPost(db, postId, now);
  } catch (error) {
    console.error('[blog] published translations', error);
    return [];
  }
}

/**
 * Public detail resolver that never hides a published post just because the
 * requested locale has no translation. Exact locale wins; otherwise a
 * published translation with another slug redirects, and finally the source
 * post is rendered as a fallback in the requested UI locale.
 */
export async function resolvePublishedArticle(
  db: D1Database,
  slug: string,
  locale: Locale = DEFAULT_LOCALE,
  now: string = new Date().toISOString(),
): Promise<ResolvedArticle | null> {
  const exact = await getPublishedPostBySlug(db, slug, now, locale);
  if (exact) {
    const contentLocale = isLocale(exact.locale) ? exact.locale : locale;
    return {
      article: articleDetailFromRow(exact, slug),
      contentLocale,
      fallback: false,
      redirectSlug: null,
      translations: await safePublishedTranslations(db, exact.id, now),
    };
  }

  const source = await getPublishedPostBySlugAnyLocale(db, slug, now, locale);
  if (!source) return null;
  const groupId = source.translation_group_id || source.id;
  const target = await getPublishedPostByGroupAndLocale(db, groupId, locale, now);
  if (target && target.id !== source.id) {
    return {
      article: articleDetailFromRow(target, slug),
      contentLocale: locale,
      fallback: false,
      redirectSlug: target.slug,
      translations: await safePublishedTranslations(db, target.id, now),
    };
  }

  const contentLocale = isLocale(source.locale) ? source.locale : DEFAULT_LOCALE;
  return {
    article: articleDetailFromRow(source, slug),
    contentLocale,
    fallback: true,
    redirectSlug: null,
    translations: await safePublishedTranslations(db, source.id, now),
  };
}
