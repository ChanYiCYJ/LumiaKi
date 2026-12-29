import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { PageRepository } from '@/server/db/page-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { PageService, pageToRecord } from '@/server/services/page-service';
import { recordAudit } from '@/server/services/audit-helper';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { pageTranslationCreateSchema } from '@/server/validation/page';
import { requireMultilingual } from '@/server/services/multilingual';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能创建译文');
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const input = await parseJsonBody(context.request, pageTranslationCreateSchema);
    const env = getEnv();
    await requireMultilingual(env);
    const repo = new PageRepository(env.DB);
    const service = new PageService(repo, getDocumentCodec());
    const result = await service.createPageTranslation(id, input.locale, auth.user.id);
    if (!result) throw new NotFoundError('页面不存在');
    const fresh = await repo.getCurrentById(result.record.id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: result.created ? 'page.create_translation' : 'page.translation_exists',
      resourceType: 'page',
      resourceId: result.record.id,
      metadata: {
        sourcePageId: id,
        locale: input.locale,
        created: result.created,
      },
    });
    return jsonResponse(
      {
        page: pageToRecord(fresh ?? result.record),
        created: result.created,
      },
      context,
      { status: result.created ? 201 : 200 },
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'pages:write', limit: 60, windowSeconds: 60 },
  },
);
