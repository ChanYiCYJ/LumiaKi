import type { APIRoute } from 'astro';

import { DEFAULT_LOCALE, parseLocale } from '@/i18n/config';
import { errorResponse, jsonResponse } from '@/server/blog/http';
import { getTagsWithPosts } from '@/server/blog/service';

export const GET: APIRoute = async ({ url }) => {
  try {
    const locale = parseLocale(url.searchParams.get('locale')) ?? DEFAULT_LOCALE;
    return jsonResponse({ items: await getTagsWithPosts(locale) });
  } catch (error) {
    console.error('[api/blog/tags]', error);
    return errorResponse(500, 'Unable to load tags.');
  }
};
