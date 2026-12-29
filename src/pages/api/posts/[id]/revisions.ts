import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAuth } from '@/server/http/api';
import { NotFoundError } from '@/server/http/errors';
import { PostRepository } from '@/server/db/post-repository';

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const repo = new PostRepository(env.DB);
    const post = await repo.getCurrentById(id);
    if (!post) throw new NotFoundError('文章不存在');
    if (auth.user.role === 'viewer' && post.status !== 'published') {
      throw new NotFoundError('文章不存在');
    }
    const revisions = await repo.listRevisions(id);
    return jsonResponse({ revisions }, context);
  },
  { auth: 'required', csrf: false },
);
