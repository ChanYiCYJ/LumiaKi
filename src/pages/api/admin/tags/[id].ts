import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import {
  withApi,
  jsonResponse,
  noContentResponse,
  parseJsonBody,
  requireAdmin,
  requireAuth,
} from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { TaxonomyRepository } from '@/server/db/taxonomy-repository';
import { TaxonomyService } from '@/server/services/taxonomy-service';
import { recordAudit } from '@/server/services/audit-helper';
import { tagUpdateSchema } from '@/server/validation/taxonomy';

export const PATCH: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能修改标签');
    const id = context.params.id;
    if (!id) throw new NotFoundError('标签不存在');
    const env = getEnv();
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const existing = await service.getTagById(id);
    if (!existing) throw new NotFoundError('标签不存在');
    const input = await parseJsonBody(context.request, tagUpdateSchema);
    const tag = await service.updateTag(id, {
      name: input.name ?? existing.name,
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      ...(input.translations !== undefined ? { translations: input.translations } : {}),
    });
    if (!tag) throw new NotFoundError('标签不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'taxonomy.tag.update',
      resourceType: 'tag',
      resourceId: id,
      metadata: { name: tag.name, slug: tag.slug },
    });
    return jsonResponse({ tag }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'taxonomy:write', limit: 60, windowSeconds: 60 },
  },
);

export const DELETE: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const id = context.params.id;
    if (!id) throw new NotFoundError('标签不存在');
    const env = getEnv();
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const existing = await service.getTagById(id);
    if (!existing) throw new NotFoundError('标签不存在');
    await service.deleteTag(id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'taxonomy.tag.delete',
      resourceType: 'tag',
      resourceId: id,
      metadata: { name: existing.name, slug: existing.slug, postCount: existing.postCount },
    });
    return noContentResponse(context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'taxonomy:write', limit: 60, windowSeconds: 60 },
  },
);
