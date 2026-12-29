import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAdmin } from '@/server/http/api';
import { NotFoundError } from '@/server/http/errors';
import { PostRepository } from '@/server/db/post-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { ContentService, postToDocument } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import {
  scheduleAutoPostTranslations,
} from '@/server/services/translation-job-service';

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
    // Automatic translation runs in the background and never blocks publish.
    // Without an AI model configured no jobs are enqueued; the public site
    // continues to fall back to this original.
    let translationJobs: Array<{ id: string; targetLocale: string; status: string }> = [];
    try {
      const cf = (context.locals as { cfContext?: { waitUntil(promise: Promise<unknown>): void } })
        .cfContext;
      const queued = await scheduleAutoPostTranslations(env, id, auth.user.id, cf);
      translationJobs = queued.map((job) => ({
        id: job.id,
        targetLocale: job.targetLocale,
        status: job.status,
      }));
    } catch (error) {
      // Translation is best-effort; a failure must never fail the publish.
      console.error('[posts/publish] could not enqueue translations', {
        postId: id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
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
        translationJobs,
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
