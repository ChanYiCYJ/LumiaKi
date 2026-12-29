import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAdmin } from '@/server/http/api';
import { NotFoundError } from '@/server/http/errors';
import { PageRepository } from '@/server/db/page-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { PageService, pageToRecord } from '@/server/services/page-service';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { recordAudit } from '@/server/services/audit-helper';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const service = new PageService(new PageRepository(env.DB), getDocumentCodec());
    const page = await service.publishPageRow(id);
    if (!page) throw new NotFoundError('页面不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'page.publish',
      resourceType: 'page',
      resourceId: id,
      metadata: { version: page.version },
    });
    return jsonResponse(
      {
        page: {
          ...pageToRecord(page),
          hasUnpublishedChanges: page.hasUnpublishedChanges,
          currentRevisionId: page.currentRevisionId,
          publishedRevisionId: page.publishedRevisionId,
          publishedAt: page.publishedAt,
        },
      },
      context,
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'pages:publish', limit: 30, windowSeconds: 60 },
  },
);
