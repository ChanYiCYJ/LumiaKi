import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAdmin } from '@/server/http/api';
import { NotFoundError } from '@/server/http/errors';
import { PostRepository } from '@/server/db/post-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { ContentService, postToDocument } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const env = getEnv();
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
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'post.publish',
      resourceType: 'post',
      resourceId: id,
      metadata: { version: post.version },
    });
    return jsonResponse(
      {
        post: {
          ...postToDocument(post),
          hasUnpublishedChanges: post.hasUnpublishedChanges,
          currentRevisionId: post.currentRevisionId,
          publishedRevisionId: post.publishedRevisionId,
          publishedAt: post.publishedAt,
        },
      },
      context,
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'posts:publish', limit: 30, windowSeconds: 60 },
  },
);
