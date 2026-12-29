import type { APIRoute } from 'astro';

import { errorResponse, jsonResponse } from '@/server/blog/http';
import { getCategoriesWithPosts } from '@/server/blog/service';

export const GET: APIRoute = async () => {
  try {
    return jsonResponse({ items: await getCategoriesWithPosts() });
  } catch (error) {
    console.error('[api/blog/categories]', error);
    return errorResponse(500, 'Unable to load categories.');
  }
};
