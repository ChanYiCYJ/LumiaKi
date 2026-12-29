import type { APIRoute } from 'astro';

import { parseLocale } from '@/i18n/config';
import { getEnv } from '@/server/env';
import { errorResponse, jsonResponse } from '@/server/blog/http';
import { resolveArticle } from '@/server/blog/service';
import { resolvePublicLocale } from '@/server/services/multilingual';

export const GET: APIRoute = async ({ params, url }) => {
  try {
    const slug = params.slug?.trim();
    if (!slug) return errorResponse(404, 'Article not found.');
    const locale = await resolvePublicLocale(getEnv(), parseLocale(url.searchParams.get('locale')));
    const resolved = await resolveArticle(slug, locale);
    if (!resolved) return errorResponse(404, 'Article not found.');
    return jsonResponse({
      article: resolved.article,
      fallback: resolved.fallback,
      contentLocale: resolved.contentLocale,
      translations: resolved.translations,
    });
  } catch (error) {
    console.error('[api/blog/posts/:slug]', error);
    return errorResponse(500, 'Unable to load this article.');
  }
};
