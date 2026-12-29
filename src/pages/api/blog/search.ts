import type { APIRoute } from 'astro';

import { errorResponse, jsonResponse } from '@/server/blog/http';
import { searchPosts } from '@/server/blog/service';

export const GET: APIRoute = async ({ url }) => {
  try {
    const query = url.searchParams.get('q') ?? '';
    if (!query.trim()) {
      return jsonResponse({ query: '', terms: [], total: 0, items: [] }, { cacheSeconds: 0 });
    }
    return jsonResponse(await searchPosts(query));
  } catch (error) {
    console.error('[api/blog/search]', error);
    return errorResponse(500, 'Search is temporarily unavailable.');
  }
};
