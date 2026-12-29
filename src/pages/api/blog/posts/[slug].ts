import type { APIRoute } from 'astro';

import { DEFAULT_LOCALE, parseLocale } from '@/i18n/config';
import { errorResponse, jsonResponse } from '@/server/blog/http';
import { getArticle } from '@/server/blog/service';

export const GET: APIRoute = async ({ params, url }) => {
  try {
    const slug = params.slug?.trim();
    if (!slug) return errorResponse(404, 'Article not found.');
    const locale = parseLocale(url.searchParams.get('locale')) ?? DEFAULT_LOCALE;
    const article = await getArticle(slug, locale);
    if (!article) return errorResponse(404, 'Article not found.');
    return jsonResponse({ article });
  } catch (error) {
    console.error('[api/blog/posts/:slug]', error);
    return errorResponse(500, 'Unable to load this article.');
  }
};
