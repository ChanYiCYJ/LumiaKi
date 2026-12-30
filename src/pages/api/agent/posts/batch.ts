import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { ForbiddenError } from '@/server/http/errors';
import { parseAgentJsonBody, requireAgentScope, withAgentApi } from '@/server/http/agent-api';
import { AuditRepository } from '@/server/db/audit-repository';
import { PostRepository } from '@/server/db/post-repository';
import { ContentService } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import { agentPostBatchSchema } from '@/server/validation/agent';
import {
  enqueueAutoPostTranslations,
  schedulePostTranslationJobs,
} from '@/server/services/translation-job-service';

export const POST: APIRoute = withAgentApi(
  { scope: null, rateLimit: { scope: 'agent:posts-batch', limit: 30, windowSeconds: 60 } },
  async ({ context, actor, env }) => {
    const input = await parseAgentJsonBody(context.request, agentPostBatchSchema);
    requireAgentScope(actor, input.action === 'delete' ? 'posts:delete' : 'posts:publish');
    if (actor.user.role !== 'admin') {
      throw new ForbiddenError('该操作需要管理员账号签发的 API 令牌');
    }
    const ids = [...new Set(input.ids)];
    const repo = new PostRepository(env.DB);
    const audit = new AuditRepository(env.DB);
    const cf = (context.locals as { cfContext?: { waitUntil(promise: Promise<unknown>): void } })
      .cfContext;

    if (input.action === 'delete') {
      const deleted = await repo.deletePosts(ids);
      await recordAudit(audit, {
        requestId: context.locals.requestId,
        actorId: actor.user.id,
        action: 'post.batch_delete',
        resourceType: 'post',
        metadata: { requested: input.ids.length, deleted, tokenId: actor.tokenId },
      });
      return jsonResponse({ action: 'delete', requested: input.ids.length, deleted }, context);
    }

    const service = new ContentService(repo);
    const succeeded: string[] = [];
    const failed: Array<{ id: string; message: string }> = [];
    const pendingTranslationJobs: string[] = [];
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
          const queued = await enqueueAutoPostTranslations(env, id, actor.user.id);
          for (const job of queued) {
            if (job.status === 'queued' || job.status === 'running') {
              pendingTranslationJobs.push(job.id);
            }
          }
        } catch (error) {
          console.error('[agent/posts/batch] translation enqueue failed', {
            id,
            message: error instanceof Error ? error.message : String(error),
          });
        }
        await recordAudit(audit, {
          requestId: context.locals.requestId,
          actorId: actor.user.id,
          action: 'post.publish',
          resourceType: 'post',
          resourceId: id,
          metadata: { version: post.version, batch: true, tokenId: actor.tokenId },
        });
      } catch (error) {
        failed.push({ id, message: error instanceof Error ? error.message : '发布失败' });
      }
    }
    schedulePostTranslationJobs(
      env,
      pendingTranslationJobs,
      cf,
      `agent-batch:${pendingTranslationJobs.length}`,
    );
    await recordAudit(audit, {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'post.batch_publish',
      resourceType: 'post',
      metadata: {
        requested: ids.length,
        succeeded: succeeded.length,
        failed: failed.length,
        tokenId: actor.tokenId,
      },
    });
    return jsonResponse(
      { action: 'publish', requested: input.ids.length, succeeded, failed },
      context,
    );
  },
);
