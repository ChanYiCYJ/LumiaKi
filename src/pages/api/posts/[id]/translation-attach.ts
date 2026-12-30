import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { PostRepository } from '@/server/db/post-repository';
import { ContentService, postToDocument } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import { attachPostTranslation } from '@/server/services/translation-link-service';
import { requireMultilingual } from '@/server/services/multilingual';
import { translationAttachSchema } from '@/server/validation/translation';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能关联译文');
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const input = await parseJsonBody(context.request, translationAttachSchema);
    const env = getEnv();
    await requireMultilingual(env);

    const result = await attachPostTranslation(env, id, input.targetId);
    const repo = new PostRepository(env.DB);
    const service = new ContentService(repo);
    const fresh = await repo.getCurrentById(result.target.id);
    if (!fresh) throw new NotFoundError('目标文章不存在');
    const taxonomy = await service.getTaxonomy(fresh.id);

    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'post.translation_attach',
      resourceType: 'post',
      resourceId: fresh.id,
      metadata: {
        sourcePostId: result.source.id,
        targetPostId: fresh.id,
        translationGroupId: result.groupId,
        previousTranslationGroupId: result.previousGroupId,
        locale: fresh.locale,
        attached: result.attached,
      },
    });

    return jsonResponse(
      {
        post: {
          ...postToDocument(fresh),
          taxonomy,
        },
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
    rateLimit: { scope: 'posts:translation-attach', limit: 30, windowSeconds: 60 },
  },
);
