import type { APIRoute } from 'astro';

import { parseLocale } from '@/i18n/config';
import { getEnv } from '@/server/env';
import type { PostSort } from '@/lib/content/types';
import { errorResponse, jsonResponse, parsePositiveInteger } from '@/server/blog/http';
import { listPosts } from '@/server/blog/service';
import { resolvePublicLocale } from '@/server/services/multilingual';

export const GET: APIRoute = async ({ url }) => {
  try {
    const sort: PostSort = url.searchParams.get('sort') === 'oldest' ? 'oldest' : 'newest';
    const result = await listPosts({
      page: parsePositiveInteger(url.searchParams.get('page'), 1, 100_000),
      pageSize: parsePositiveInteger(url.searchParams.get('pageSize'), 9, 50),
      categorySlug: url.searchParams.get('category') ?? undefined,
      tagSlug: url.searchParams.get('tag') ?? undefined,
      query: url.searchParams.get('q') ?? undefined,
      sort,
      locale: await resolvePublicLocale(getEnv(), parseLocale(url.searchParams.get('locale'))),
    });
    return jsonResponse(result);
  } catch (error) {
    console.error('[api/blog/posts]', error);
    return errorResponse(500, 'Unable to load published articles.');
  }
};
