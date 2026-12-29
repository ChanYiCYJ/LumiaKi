import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentQuery, withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { PageRepository } from '@/server/db/page-repository';
import { agentRevisionsQuerySchema } from '@/server/validation/agent';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:pages-read', limit: 120, windowSeconds: 60 } },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const query = await parseAgentQuery(context.url, agentRevisionsQuerySchema);
    const repo = new PageRepository(env.DB);
    const current = await repo.getCurrentById(id);
    if (!current) throw new NotFoundError('页面不存在');
    if (actor.user.role === 'viewer' && current.status !== 'published') {
      throw new NotFoundError('页面不存在');
    }
    const revisions = (await repo.listRevisions(id)).slice(0, query.limit);
    return jsonResponse({ revisions }, context);
  },
);
