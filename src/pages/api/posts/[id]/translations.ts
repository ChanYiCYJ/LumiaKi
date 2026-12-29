import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { PostRepository } from '@/server/db/post-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { ContentService, postToDocument } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import { postTranslationCreateSchema } from '@/server/validation/content';
import { requireMultilingual } from '@/server/services/multilingual';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能创建译文');
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const input = await parseJsonBody(context.request, postTranslationCreateSchema);
    const env = getEnv();
    await requireMultilingual(env);
    const repo = new PostRepository(env.DB);
    const service = new ContentService(repo);
    const result = await service.createPostTranslation(id, input.locale, auth.user.id);
    if (!result) throw new NotFoundError('文章不存在');
    const fresh = await service.getCurrentPost(result.record.id);
    const taxonomy = await service.getTaxonomy(result.record.id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: result.created ? 'post.create_translation' : 'post.translation_exists',
      resourceType: 'post',
      resourceId: result.record.id,
      metadata: {
        sourcePostId: id,
        locale: input.locale,
        created: result.created,
      },
    });
    return jsonResponse(
      {
        post: {
          ...postToDocument(fresh ?? result.record),
          taxonomy,
        },
        created: result.created,
      },
      context,
      { status: result.created ? 201 : 200 },
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'posts:write', limit: 60, windowSeconds: 60 },
  },
);
