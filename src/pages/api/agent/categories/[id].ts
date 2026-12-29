import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { TaxonomyRepository } from '@/server/db/taxonomy-repository';
import { TaxonomyService } from '@/server/services/taxonomy-service';
import { recordAudit } from '@/server/services/audit-helper';
import { categoryUpdateSchema } from '@/server/validation/taxonomy';

export const PATCH: APIRoute = withAgentApi(
  {
    scope: 'taxonomy:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:taxonomy-write', limit: 60, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('分类不存在');
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const existing = await service.getCategoryById(id);
    if (!existing) throw new NotFoundError('分类不存在');
    const input = await parseAgentJsonBody(context.request, categoryUpdateSchema);
    const category = await service.updateCategory(id, {
      name: input.name ?? existing.name,
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      description: input.description !== undefined ? input.description : existing.description,
    });
    if (!category) throw new NotFoundError('分类不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'taxonomy.category.update',
      resourceType: 'category',
      resourceId: id,
      metadata: { name: category.name, slug: category.slug, tokenId: actor.tokenId },
    });
    return jsonResponse({ category }, context);
  },
);

export const DELETE: APIRoute = withAgentApi(
  {
    scope: 'taxonomy:delete',
    adminOnly: true,
    editorOnly: true,
    rateLimit: { scope: 'agent:taxonomy-delete', limit: 30, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('分类不存在');
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const existing = await service.getCategoryById(id);
    if (!existing) throw new NotFoundError('分类不存在');
    await service.deleteCategory(id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'taxonomy.category.delete',
      resourceType: 'category',
      resourceId: id,
      metadata: {
        name: existing.name,
        slug: existing.slug,
        postCount: existing.postCount,
        tokenId: actor.tokenId,
      },
    });
    return jsonResponse({ deleted: true, id }, context);
  },
);
