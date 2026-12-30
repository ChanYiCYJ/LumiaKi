import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { PageRepository } from '@/server/db/page-repository';
import { pageToRecord } from '@/server/services/page-service';
import { recordAudit } from '@/server/services/audit-helper';
import { attachPageTranslation } from '@/server/services/translation-link-service';
import { requireMultilingual } from '@/server/services/multilingual';
import { translationAttachSchema } from '@/server/validation/translation';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能关联译文');
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const input = await parseJsonBody(context.request, translationAttachSchema);
    const env = getEnv();
    await requireMultilingual(env);

    const result = await attachPageTranslation(env, id, input.targetId);
    const fresh = await new PageRepository(env.DB).getCurrentById(result.target.id);
    if (!fresh) throw new NotFoundError('目标页面不存在');

    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'page.translation_attach',
      resourceType: 'page',
      resourceId: fresh.id,
      metadata: {
        sourcePageId: result.source.id,
        targetPageId: fresh.id,
        translationGroupId: result.groupId,
        previousTranslationGroupId: result.previousGroupId,
        locale: fresh.locale,
        attached: result.attached,
      },
    });

    return jsonResponse(
      {
        page: pageToRecord(fresh),
        attached: result.attached,
        sourceId: result.source.id,
        translationGroupId: result.groupId,
      },
      context,
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'pages:translation-attach', limit: 30, windowSeconds: 60 },
  },
);
