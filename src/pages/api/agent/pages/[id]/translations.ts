import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { PageRepository } from '@/server/db/page-repository';
import { PageService, pageToDetail } from '@/server/services/page-service';
import { recordAudit } from '@/server/services/audit-helper';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { pageTranslationCreateSchema } from '@/server/validation/page';
import { requireMultilingual } from '@/server/services/multilingual';

/**
 * Creates (or reuses) a same-group draft translation of a page. Drafts are
 * never public until published through the separate publish endpoint.
 */
export const POST: APIRoute = withAgentApi(
  {
    scope: 'pages:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:pages-translate', limit: 30, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const input = await parseAgentJsonBody(context.request, pageTranslationCreateSchema);
    await requireMultilingual(env);
    const repo = new PageRepository(env.DB);
    const service = new PageService(repo, getDocumentCodec());
    const result = await service.createPageTranslation(id, input.locale, actor.user.id);
    if (!result) throw new NotFoundError('页面不存在');
    const fresh = await repo.getCurrentById(result.record.id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: result.created ? 'page.create_translation' : 'page.translation_exists',
      resourceType: 'page',
      resourceId: result.record.id,
      metadata: {
        sourcePageId: id,
        locale: input.locale,
        created: result.created,
        tokenId: actor.tokenId,
      },
    });
    return jsonResponse(
      {
        page: pageToDetail(fresh ?? result.record),
        created: result.created,
      },
      context,
      { status: result.created ? 201 : 200 },
    );
  },
);
