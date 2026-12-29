import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, parseAgentQuery, withAgentApi } from '@/server/http/agent-api';
import { AuditRepository } from '@/server/db/audit-repository';
import { PageRepository } from '@/server/db/page-repository';
import { PageService, pageToDetail } from '@/server/services/page-service';
import { recordAudit } from '@/server/services/audit-helper';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { pageCreateSchema, resolvePageCreateSchema } from '@/server/validation/page';
import { agentListPagesQuerySchema } from '@/server/validation/agent';
import { assertLocaleWriteAllowed } from '@/server/services/multilingual';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:pages-read', limit: 120, windowSeconds: 60 } },
  async ({ context, actor, env }) => {
    const query = await parseAgentQuery(context.url, agentListPagesQuerySchema);
    const repo = new PageRepository(env.DB);
    const service = new PageService(repo, getDocumentCodec());
    const pages = await service.listAll(query.limit);
    const visible = actor.user.role === 'viewer' ? pages.filter((page) => page.status === 'published') : pages;
    return jsonResponse({ pages: visible }, context);
  },
);

export const POST: APIRoute = withAgentApi(
  {
    scope: 'pages:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:pages-write', limit: 60, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const input = await parseAgentJsonBody(context.request, pageCreateSchema);
    await assertLocaleWriteAllowed(env, input.locale);
    const repo = new PageRepository(env.DB);
    const service = new PageService(repo, getDocumentCodec());
    const created = await service.savePageDraft({
      title: input.title,
      ...(input.slug ? { slug: input.slug } : {}),
      ...(input.locale ? { locale: input.locale } : {}),
      schema: resolvePageCreateSchema(input),
      actorId: actor.user.id,
    });
    const fresh = await repo.getCurrentById(created.id);
    if (!fresh) throw new Error('Failed to reload created page');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'page.create_draft',
      resourceType: 'page',
      resourceId: fresh.id,
      metadata: {
        version: fresh.version,
        title: fresh.title,
        tokenId: actor.tokenId,
        locale: fresh.locale,
        ...(input.template ? { template: input.template } : {}),
      },
    });
    return jsonResponse({ page: pageToDetail(fresh) }, context, { status: 201 });
  },
);
