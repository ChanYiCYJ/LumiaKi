import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { PostRepository } from '@/server/db/post-repository';
import { ContentService, postToDetail } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import { postTranslationCreateSchema } from '@/server/validation/content';
import { requireMultilingual } from '@/server/services/multilingual';

/**
 * Creates (or reuses) a same-group draft translation of a post. This is the
 * explicit, opt-in path an Agent uses when the user asks for a specific
 * language version; it never publishes and never overwrites the original.
 */
export const POST: APIRoute = withAgentApi(
  {
    scope: 'posts:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:posts-translate', limit: 30, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const input = await parseAgentJsonBody(context.request, postTranslationCreateSchema);
    await requireMultilingual(env);
    const repo = new PostRepository(env.DB);
    const service = new ContentService(repo);
    const result = await service.createPostTranslation(id, input.locale, actor.user.id);
    if (!result) throw new NotFoundError('文章不存在');
    const fresh = await service.getCurrentPost(result.record.id);
    const taxonomy = await service.getTaxonomy(result.record.id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: result.created ? 'post.create_translation' : 'post.translation_exists',
      resourceType: 'post',
      resourceId: result.record.id,
      metadata: {
        sourcePostId: id,
        locale: input.locale,
        created: result.created,
        tokenId: actor.tokenId,
      },
    });
    return jsonResponse(
      {
        post: postToDetail(fresh ?? result.record, taxonomy),
        created: result.created,
      },
      context,
      { status: result.created ? 201 : 200 },
    );
  },
);
