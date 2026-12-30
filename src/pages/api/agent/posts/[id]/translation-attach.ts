import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { PostRepository } from '@/server/db/post-repository';
import { ContentService, postToDetail } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import { requireMultilingual } from '@/server/services/multilingual';
import { attachPostTranslation } from '@/server/services/translation-link-service';
import { translationAttachSchema } from '@/server/validation/translation';

/**
 * Explicit Agent path for attaching an independently imported/created post as
 * a translation in the current group. Only the group relationship changes.
 */
export const POST: APIRoute = withAgentApi(
  {
    scope: 'posts:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:posts-translation-attach', limit: 30, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const input = await parseAgentJsonBody(context.request, translationAttachSchema);
    await requireMultilingual(env);
    const result = await attachPostTranslation(env, id, input.targetId);
    const repo = new PostRepository(env.DB);
    const service = new ContentService(repo);
    const fresh = await service.getCurrentPost(result.target.id);
    if (!fresh) throw new NotFoundError('目标文章不存在');
    const taxonomy = await service.getTaxonomy(fresh.id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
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
        tokenId: actor.tokenId,
      },
    });
    return jsonResponse(
      {
        post: postToDetail(fresh, taxonomy),
        attached: result.attached,
        sourceId: result.source.id,
        translationGroupId: result.groupId,
      },
      context,
    );
  },
);
