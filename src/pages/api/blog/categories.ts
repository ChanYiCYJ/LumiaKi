import type { APIRoute } from 'astro';

import { DEFAULT_LOCALE, parseLocale } from '@/i18n/config';
import { errorResponse, jsonResponse } from '@/server/blog/http';
import { getCategoriesWithPosts } from '@/server/blog/service';

export const GET: APIRoute = async ({ url }) => {
  try {
    const locale = parseLocale(url.searchParams.get('locale')) ?? DEFAULT_LOCALE;
    return jsonResponse({ items: await getCategoriesWithPosts(locale) });
  } catch (error) {
    console.error('[api/blog/categories]', error);
    return errorResponse(500, 'Unable to load categories.');
  }
};
