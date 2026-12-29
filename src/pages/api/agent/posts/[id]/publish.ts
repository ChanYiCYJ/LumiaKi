import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { PostRepository } from '@/server/db/post-repository';
import { ContentService, postToDetail } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import { scheduleAutoPostTranslations } from '@/server/services/translation-job-service';

export const POST: APIRoute = withAgentApi(
  {
    scope: 'posts:publish',
    adminOnly: true,
    editorOnly: true,
    rateLimit: { scope: 'agent:posts-publish', limit: 30, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const service = new ContentService(new PostRepository(env.DB));
    const existing = await service.getCurrentPost(id);
    if (!existing) throw new NotFoundError('文章不存在');
    if (!existing.title.trim() || !existing.litexml.trim()) {
      throw new NotFoundError('文章内容为空，不能发布');
    }
    const post = await service.publishPostRow(id);
    if (!post) throw new NotFoundError('文章不存在');
    try {
      const cf = (context.locals as { cfContext?: { waitUntil(promise: Promise<unknown>): void } })
        .cfContext;
      await scheduleAutoPostTranslations(env, id, actor.user.id, cf);
    } catch (error) {
      console.error('[agent/posts/publish] translation scheduling failed', {
        id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'post.publish',
      resourceType: 'post',
      resourceId: id,
      metadata: { version: post.version, tokenId: actor.tokenId },
    });
    return jsonResponse(
      { post: postToDetail(post, await service.getTaxonomy(id)) },
      context,
    );
  },
);
