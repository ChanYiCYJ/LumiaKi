import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAdmin, requireAuth } from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { PageRepository } from '@/server/db/page-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { PageService, pageToRecord } from '@/server/services/page-service';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { recordAudit } from '@/server/services/audit-helper';
import { pageUpdateSchema as updateSchema } from '@/server/validation/page';

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const repo = new PageRepository(env.DB);
    const current = await repo.getCurrentById(id);
    if (!current) throw new NotFoundError('页面不存在');
    if (auth.user.role === 'viewer' && current.status !== 'published') {
      throw new NotFoundError('页面不存在');
    }
    return jsonResponse(
      {
        page: {
          ...pageToRecord(current),
          hasUnpublishedChanges: current.hasUnpublishedChanges,
          currentRevisionId: current.currentRevisionId,
          publishedRevisionId: current.publishedRevisionId,
          publishedAt: current.publishedAt,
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
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能修改页面');
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const input = await parseJsonBody(context.request, updateSchema);
    const repo = new PageRepository(env.DB);
    const existing = await repo.getCurrentById(id);
    if (!existing) throw new NotFoundError('页面不存在');
    const pageService = new PageService(repo, getDocumentCodec());
    const page = await pageService.savePageDraft({
      id,
      title: input.title ?? existing.title,
      schema: input.schema ?? existing.schema,
      actorId: auth.user.id,
    });
    if (input.slug) await pageService.updatePageSlug(id, input.slug);
    const fresh = await repo.getCurrentById(id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'page.update_draft',
      resourceType: 'page',
      resourceId: id,
      metadata: {
        version: page.version,
        ...(input.slug ? { slug: input.slug } : {}),
        previousStatus: existing.status,
        hasUnpublishedChanges: fresh?.hasUnpublishedChanges ?? false,
      },
    });
    return jsonResponse(
      {
        page: {
          ...(fresh ? pageToRecord(fresh) : page),
          ...(fresh
            ? {
                hasUnpublishedChanges: fresh.hasUnpublishedChanges,
                currentRevisionId: fresh.currentRevisionId,
                publishedRevisionId: fresh.publishedRevisionId,
                publishedAt: fresh.publishedAt,
              }
            : {}),
        },
      },
      context,
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'pages:write', limit: 60, windowSeconds: 60 },
  },
);

export const DELETE: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const repo = new PageRepository(env.DB);
    const existing = await repo.getCurrentById(id);
    if (!existing) throw new NotFoundError('页面不存在');
    const service = new PageService(repo, getDocumentCodec());
    const deleted = await service.deletePage(id);
    if (!deleted) throw new NotFoundError('页面不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'page.delete',
      resourceType: 'page',
      resourceId: id,
      metadata: { title: existing.title, slug: existing.slug },
    });
    return jsonResponse({ deleted: true }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'pages:write', limit: 60, windowSeconds: 60 },
  },
);
