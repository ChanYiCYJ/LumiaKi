import type { APIRoute } from 'astro';

import { parseLocale } from '@/i18n/config';
import { getEnv } from '@/server/env';
import { errorResponse, jsonResponse } from '@/server/blog/http';
import { getCategoriesWithPosts } from '@/server/blog/service';
import { resolvePublicLocale } from '@/server/services/multilingual';

export const GET: APIRoute = async ({ url }) => {
  try {
    const locale = await resolvePublicLocale(getEnv(), parseLocale(url.searchParams.get('locale')));
    return jsonResponse({ items: await getCategoriesWithPosts(locale) });
  } catch (error) {
    console.error('[api/blog/categories]', error);
    return errorResponse(500, 'Unable to load categories.');
  }
};
