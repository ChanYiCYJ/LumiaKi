import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAdmin } from '@/server/http/api';
import { AuditRepository } from '@/server/db/audit-repository';
import { PostRepository } from '@/server/db/post-repository';
import { ContentService } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import { scheduleAutoPostTranslations } from '@/server/services/translation-job-service';

const batchSchema = z
  .object({
    action: z.enum(['delete', 'publish']),
    ids: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
  })
  .strict();

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const input = await parseJsonBody(context.request, batchSchema);
    const ids = [...new Set(input.ids)];
    const env = getEnv();
    const repo = new PostRepository(env.DB);
    const audit = new AuditRepository(env.DB);
    const cf = (context.locals as { cfContext?: { waitUntil(promise: Promise<unknown>): void } })
      .cfContext;

    if (input.action === 'delete') {
      const deleted = await repo.deletePosts(ids);
      await recordAudit(audit, {
        requestId: context.locals.requestId,
        actorId: auth.user.id,
        action: 'post.batch_delete',
        resourceType: 'post',
        metadata: { requested: input.ids.length, deleted },
      });
      return jsonResponse({ action: 'delete', deleted, succeeded: [], failed: [] }, context);
    }

    const service = new ContentService(repo);
    const succeeded: string[] = [];
    const failed: Array<{ id: string; message: string }> = [];
    for (const id of ids) {
      try {
        const existing = await service.getCurrentPost(id);
        if (!existing) {
          failed.push({ id, message: '文章不存在' });
          continue;
        }
        if (!existing.title.trim() || !existing.litexml.trim()) {
          failed.push({ id, message: '文章内容为空，不能发布' });
          continue;
        }
        const post = await service.publishPostRow(id);
        if (!post) {
          failed.push({ id, message: '文章不存在' });
          continue;
        }
        succeeded.push(id);
        try {
          await scheduleAutoPostTranslations(env, id, auth.user.id, cf);
        } catch (error) {
          console.error('[admin/posts/batch] translation scheduling failed', {
            id,
            message: error instanceof Error ? error.message : String(error),
          });
        }
        await recordAudit(audit, {
          requestId: context.locals.requestId,
          actorId: auth.user.id,
          action: 'post.publish',
          resourceType: 'post',
          resourceId: id,
          metadata: { version: post.version, batch: true },
        });
      } catch (error) {
        failed.push({ id, message: error instanceof Error ? error.message : '发布失败' });
      }
    }
    await recordAudit(audit, {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'post.batch_publish',
      resourceType: 'post',
      metadata: { requested: ids.length, succeeded: succeeded.length, failed: failed.length },
    });
    return jsonResponse({ action: 'publish', succeeded, failed }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'posts:batch', limit: 30, windowSeconds: 60 },
  },
);
