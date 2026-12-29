import type { APIRoute } from 'astro';

import { parseLocale } from '@/i18n/config';
import { getEnv } from '@/server/env';
import { errorResponse, jsonResponse } from '@/server/blog/http';
import { getTagsWithPosts } from '@/server/blog/service';
import { resolvePublicLocale } from '@/server/services/multilingual';

export const GET: APIRoute = async ({ url }) => {
  try {
    const locale = await resolvePublicLocale(getEnv(), parseLocale(url.searchParams.get('locale')));
    return jsonResponse({ items: await getTagsWithPosts(locale) });
  } catch (error) {
    console.error('[api/blog/tags]', error);
    return errorResponse(500, 'Unable to load tags.');
  }
};
