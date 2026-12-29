import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentQuery, withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { PostRepository } from '@/server/db/post-repository';
import { agentRevisionsQuerySchema } from '@/server/validation/agent';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:posts-read', limit: 120, windowSeconds: 60 } },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const query = await parseAgentQuery(context.url, agentRevisionsQuerySchema);
    const repo = new PostRepository(env.DB);
    const post = await repo.getCurrentById(id);
    if (!post) throw new NotFoundError('文章不存在');
    if (actor.user.role === 'viewer' && post.status !== 'published') {
      throw new NotFoundError('文章不存在');
    }
    const revisions = (await repo.listRevisions(id)).slice(0, query.limit);
    return jsonResponse({ revisions }, context);
  },
);
