import type { APIRoute } from 'astro';

import { errorResponse, jsonResponse } from '@/server/blog/http';
import { getArticle } from '@/server/blog/service';

export const GET: APIRoute = async ({ params }) => {
  try {
    const slug = params.slug?.trim();
    if (!slug) return errorResponse(404, 'Article not found.');
    const article = await getArticle(slug);
    if (!article) return errorResponse(404, 'Article not found.');
    return jsonResponse({ article });
  } catch (error) {
    console.error('[api/blog/posts/:slug]', error);
    return errorResponse(500, 'Unable to load this article.');
  }
};
