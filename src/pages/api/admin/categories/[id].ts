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
import { categoryUpdateSchema } from '@/server/validation/taxonomy';

export const PATCH: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能修改分类');
    const id = context.params.id;
    if (!id) throw new NotFoundError('分类不存在');
    const env = getEnv();
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const existing = await service.getCategoryById(id);
    if (!existing) throw new NotFoundError('分类不存在');
    const input = await parseJsonBody(context.request, categoryUpdateSchema);
    const category = await service.updateCategory(id, {
      name: input.name ?? existing.name,
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      description: input.description !== undefined ? input.description : existing.description,
      ...(input.translations !== undefined ? { translations: input.translations } : {}),
    });
    if (!category) throw new NotFoundError('分类不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'taxonomy.category.update',
      resourceType: 'category',
      resourceId: id,
      metadata: { name: category.name, slug: category.slug },
    });
    return jsonResponse({ category }, context);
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
    if (!id) throw new NotFoundError('分类不存在');
    const env = getEnv();
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const existing = await service.getCategoryById(id);
    if (!existing) throw new NotFoundError('分类不存在');
    await service.deleteCategory(id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'taxonomy.category.delete',
      resourceType: 'category',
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
