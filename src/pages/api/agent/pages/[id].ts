import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { PageRepository } from '@/server/db/page-repository';
import { PageService, pageToDetail } from '@/server/services/page-service';
import { recordAudit } from '@/server/services/audit-helper';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { pageUpdateSchema } from '@/server/validation/page';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:pages-read', limit: 120, windowSeconds: 60 } },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const repo = new PageRepository(env.DB);
    const current = await repo.getCurrentById(id);
    if (!current) throw new NotFoundError('页面不存在');
    if (actor.user.role === 'viewer' && current.status !== 'published') {
      throw new NotFoundError('页面不存在');
    }
    return jsonResponse({ page: pageToDetail(current) }, context);
  },
);

export const PUT: APIRoute = withAgentApi(
  {
    scope: 'pages:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:pages-write', limit: 60, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const input = await parseAgentJsonBody(context.request, pageUpdateSchema);
    const repo = new PageRepository(env.DB);
    const existing = await repo.getCurrentById(id);
    if (!existing) throw new NotFoundError('页面不存在');
    const service = new PageService(repo, getDocumentCodec());
    const hasDraftChanges = input.title !== undefined || input.schema !== undefined;
    if (hasDraftChanges) {
      await service.savePageDraft({
        id,
        title: input.title ?? existing.title,
        schema: input.schema ?? existing.schema,
        actorId: actor.user.id,
      });
    }
    if (input.slug !== undefined) {
      const slugUpdated = await service.updatePageSlug(id, input.slug);
      if (!slugUpdated) throw new NotFoundError('页面不存在');
    }
    const fresh = await repo.getCurrentById(id);
    if (!fresh) throw new NotFoundError('页面不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'page.update_draft',
      resourceType: 'page',
      resourceId: id,
      metadata: {
        version: fresh.version,
        ...(input.slug !== undefined ? { slug: fresh.slug } : {}),
        previousStatus: existing.status,
        hasUnpublishedChanges: fresh.hasUnpublishedChanges,
        tokenId: actor.tokenId,
      },
    });
    return jsonResponse({ page: pageToDetail(fresh) }, context);
  },
);

export const DELETE: APIRoute = withAgentApi(
  {
    scope: 'pages:delete',
    adminOnly: true,
    editorOnly: true,
    rateLimit: { scope: 'agent:pages-delete', limit: 30, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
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
      actorId: actor.user.id,
      action: 'page.delete',
      resourceType: 'page',
      resourceId: id,
      metadata: { title: existing.title, slug: existing.slug, tokenId: actor.tokenId },
    });
    return jsonResponse({ deleted: true, id }, context);
  },
);
