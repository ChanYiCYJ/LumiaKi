import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, requireAgentScope, withAgentApi } from '@/server/http/agent-api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { PostRepository } from '@/server/db/post-repository';
import { ContentService, postToDetail } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import { documentFromAgentInput } from '@/server/services/document-input';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { agentPostUpdateSchema } from '@/server/validation/agent';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:posts-read', limit: 120, windowSeconds: 60 } },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const service = new ContentService(new PostRepository(env.DB));
    const post = await service.getCurrentPost(id);
    if (!post) throw new NotFoundError('文章不存在');
    if (actor.user.role === 'viewer' && post.status !== 'published') {
      throw new NotFoundError('文章不存在');
    }
    return jsonResponse(
      { post: postToDetail(post, await service.getTaxonomy(id)) },
      context,
    );
  },
);

export const PUT: APIRoute = withAgentApi(
  {
    scope: 'posts:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:posts-write', limit: 60, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const input = await parseAgentJsonBody(context.request, agentPostUpdateSchema);
    if (input.publishedAt !== undefined) {
      requireAgentScope(actor, 'posts:publish');
      if (actor.user.role !== 'admin') {
        throw new ForbiddenError('修改文章发布时间需要管理员账号');
      }
    }
    const service = new ContentService(new PostRepository(env.DB));
    const existing = await service.getCurrentPost(id);
    if (!existing) throw new NotFoundError('文章不存在');

    const hasDocument = input.markdown !== undefined || input.litexml !== undefined || input.lexicalState !== undefined;
    const parsed = hasDocument
      ? await documentFromAgentInput(
          getDocumentCodec(),
          {
            ...(input.markdown !== undefined ? { markdown: input.markdown } : {}),
            ...(input.litexml !== undefined ? { litexml: input.litexml } : {}),
            ...(input.lexicalState !== undefined ? { lexicalState: input.lexicalState } : {}),
          },
          { title: input.title ?? existing.title },
        )
      : { document: undefined, warnings: [] };

    const hasDraftChanges =
      input.title !== undefined || parsed.document !== undefined || input.metadata !== undefined;
    if (hasDraftChanges) {
      const updated = await service.updatePostDraft({
        id,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(parsed.document ? { document: parsed.document } : {}),
        ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
        actorId: actor.user.id,
      });
      if (!updated) throw new NotFoundError('文章不存在');
    }
    if (input.slug !== undefined) {
      const slugUpdated = await service.updatePostSlug(id, input.slug);
      if (!slugUpdated) throw new NotFoundError('文章不存在');
    }
    if (input.publishedAt !== undefined) {
      const updatedPublishedAt = await service.updatePostPublishedAt(id, input.publishedAt);
      if (!updatedPublishedAt) throw new NotFoundError('文章不存在');
      await recordAudit(new AuditRepository(env.DB), {
        requestId: context.locals.requestId,
        actorId: actor.user.id,
        action: 'post.update_publish_time',
        resourceType: 'post',
        resourceId: id,
        metadata: {
          previousPublishedAt: existing.publishedAt,
          publishedAt: updatedPublishedAt.publishedAt,
          tokenId: actor.tokenId,
        },
      });
    }
    const fresh = await service.getCurrentPost(id);
    if (!fresh) throw new NotFoundError('文章不存在');
    const taxonomy = await service.getTaxonomy(id);
    if (hasDraftChanges || input.slug !== undefined) {
      await recordAudit(new AuditRepository(env.DB), {
        requestId: context.locals.requestId,
        actorId: actor.user.id,
        action: 'post.update_draft',
        resourceType: 'post',
        resourceId: id,
        metadata: {
          version: fresh.version,
          previousStatus: existing.status,
          hasUnpublishedChanges: fresh.hasUnpublishedChanges,
          ...(input.slug !== undefined ? { slug: fresh.slug } : {}),
          tokenId: actor.tokenId,
          warnings: parsed.warnings.length,
        },
      });
    }
    return jsonResponse({ post: postToDetail(fresh, taxonomy), warnings: parsed.warnings }, context);
  },
);

export const DELETE: APIRoute = withAgentApi(
  {
    scope: 'posts:delete',
    adminOnly: true,
    editorOnly: true,
    rateLimit: { scope: 'agent:posts-delete', limit: 30, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const service = new ContentService(new PostRepository(env.DB));
    const existing = await service.getCurrentPost(id);
    if (!existing) throw new NotFoundError('文章不存在');
    const deleted = await service.deletePost(id);
    if (!deleted) throw new NotFoundError('文章不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'post.delete',
      resourceType: 'post',
      resourceId: id,
      metadata: { title: existing.title, slug: existing.slug, tokenId: actor.tokenId },
    });
    return jsonResponse({ deleted: true, id }, context);
  },
);
