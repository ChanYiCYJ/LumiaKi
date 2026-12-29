import type { APIRoute } from 'astro';

import { getEnv } from '@/server/env';
import { clientIp, errorResponse as apiErrorResponse } from '@/server/http/api';
import { AppError } from '@/server/http/errors';
import { enforceRateLimit } from '@/server/http/rate-limit';
import { parseLocale } from '@/i18n/config';
import { errorResponse, jsonResponse } from '@/server/blog/http';
import { searchPosts } from '@/server/blog/service';
import { resolvePublicLocale } from '@/server/services/multilingual';

export const GET: APIRoute = async (context) => {
  try {
    await enforceRateLimit(getEnv(), {
      scope: 'blog:search',
      limit: 120,
      windowSeconds: 60,
      identity: clientIp(context),
    });
    const query = context.url.searchParams.get('q') ?? '';
    if (!query.trim()) {
      return jsonResponse({ query: '', terms: [], total: 0, items: [] }, { cacheSeconds: 0 });
    }
    const locale = await resolvePublicLocale(
      getEnv(),
      parseLocale(context.url.searchParams.get('locale')),
    );
    return jsonResponse(await searchPosts(query, locale));
  } catch (error) {
    if (error instanceof AppError) return apiErrorResponse(error, context);
    console.error('[api/blog/search]', error);
    return errorResponse(500, 'Search is temporarily unavailable.');
  }
};
