import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { PostRepository } from '@/server/db/post-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { ContentService, postToDocument } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { documentFromInput } from '@/server/services/document-input';
import { postUpdateSchema } from '@/server/validation/content';

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const repo = new PostRepository(env.DB);
    const post = await repo.getCurrentById(id);
    if (!post) throw new NotFoundError('文章不存在');
    if (auth.user.role === 'viewer' && post.status !== 'published') {
      throw new NotFoundError('文章不存在');
    }
    const taxonomy = await repo.getTaxonomy(id);
    const translations = await repo.listGroupTranslations(post.translationGroupId ?? post.id);
    return jsonResponse(
      {
        post: {
          ...postToDocument(post),
          hasUnpublishedChanges: post.hasUnpublishedChanges,
          revisionId: post.revisionId,
          currentRevisionId: post.currentRevisionId,
          publishedRevisionId: post.publishedRevisionId,
          publishedAt: post.publishedAt,
          taxonomy,
          translations,
        },
      },
      context,
    );
  },
  { auth: 'required', csrf: false },
);

export const PUT: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能修改文章');
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const input = await parseJsonBody(context.request, postUpdateSchema);
    const service = new ContentService(new PostRepository(env.DB));
    const existing = await service.getCurrentPost(id);
    if (!existing) throw new NotFoundError('文章不存在');
    const document =
      input.lexicalState !== undefined || input.litexml !== undefined
        ? await documentFromInput(getDocumentCodec(), {
            ...(input.lexicalState !== undefined ? { lexicalState: input.lexicalState } : {}),
            ...(input.litexml !== undefined ? { litexml: input.litexml } : {}),
          })
        : undefined;
    const updated = await service.updatePostDraft({
      id,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(document ? { document } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
      actorId: auth.user.id,
    });
    if (!updated) throw new NotFoundError('文章不存在');
    if (input.slug !== undefined) {
      const slugUpdated = await service.updatePostSlug(id, input.slug);
      if (!slugUpdated) throw new NotFoundError('文章不存在');
    }
    const fresh = await service.getCurrentPost(id);
    const taxonomy = await service.getTaxonomy(id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'post.update_draft',
      resourceType: 'post',
      resourceId: id,
      metadata: {
        version: updated.version,
        previousStatus: existing.status,
        hasUnpublishedChanges: fresh?.hasUnpublishedChanges ?? false,
        ...(input.slug !== undefined ? { slug: fresh?.slug ?? input.slug } : {}),
      },
    });
    return jsonResponse(
      {
        post: {
          ...(fresh ? postToDocument(fresh) : updated),
          ...(fresh
            ? {
                hasUnpublishedChanges: fresh.hasUnpublishedChanges,
                revisionId: fresh.revisionId,
                currentRevisionId: fresh.currentRevisionId,
                publishedRevisionId: fresh.publishedRevisionId,
                publishedAt: fresh.publishedAt,
              }
            : {}),
          taxonomy,
        },
      },
      context,
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'posts:write', limit: 60, windowSeconds: 60 },
  },
);
