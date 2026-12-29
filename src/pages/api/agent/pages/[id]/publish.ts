import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { PageRepository } from '@/server/db/page-repository';
import { PageService, pageToDetail } from '@/server/services/page-service';
import { recordAudit } from '@/server/services/audit-helper';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';

export const POST: APIRoute = withAgentApi(
  {
    scope: 'pages:publish',
    adminOnly: true,
    editorOnly: true,
    rateLimit: { scope: 'agent:pages-publish', limit: 30, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const service = new PageService(new PageRepository(env.DB), getDocumentCodec());
    const page = await service.publishPageRow(id);
    if (!page) throw new NotFoundError('页面不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'page.publish',
      resourceType: 'page',
      resourceId: id,
      metadata: { version: page.version, tokenId: actor.tokenId },
    });
    return jsonResponse({ page: pageToDetail(page) }, context);
  },
);
