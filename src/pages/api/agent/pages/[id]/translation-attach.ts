import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { PageRepository } from '@/server/db/page-repository';
import { pageToDetail } from '@/server/services/page-service';
import { recordAudit } from '@/server/services/audit-helper';
import { requireMultilingual } from '@/server/services/multilingual';
import { attachPageTranslation } from '@/server/services/translation-link-service';
import { translationAttachSchema } from '@/server/validation/translation';

/** Explicit Agent path for attaching an independent page into a group. */
export const POST: APIRoute = withAgentApi(
  {
    scope: 'pages:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:pages-translation-attach', limit: 30, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const input = await parseAgentJsonBody(context.request, translationAttachSchema);
    await requireMultilingual(env);
    const result = await attachPageTranslation(env, id, input.targetId);
    const repo = new PageRepository(env.DB);
    const fresh = await repo.getCurrentById(result.target.id);
    if (!fresh) throw new NotFoundError('目标页面不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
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
        tokenId: actor.tokenId,
      },
    });
    return jsonResponse(
      {
        page: pageToDetail(fresh),
        attached: result.attached,
        sourceId: result.source.id,
        translationGroupId: result.groupId,
      },
      context,
    );
  },
);
