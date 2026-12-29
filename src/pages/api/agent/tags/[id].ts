import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { TaxonomyRepository } from '@/server/db/taxonomy-repository';
import { TaxonomyService } from '@/server/services/taxonomy-service';
import { recordAudit } from '@/server/services/audit-helper';
import { tagUpdateSchema } from '@/server/validation/taxonomy';

export const PATCH: APIRoute = withAgentApi(
  {
    scope: 'taxonomy:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:taxonomy-write', limit: 60, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('标签不存在');
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const existing = await service.getTagById(id);
    if (!existing) throw new NotFoundError('标签不存在');
    const input = await parseAgentJsonBody(context.request, tagUpdateSchema);
    const tag = await service.updateTag(id, {
      name: input.name ?? existing.name,
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
    });
    if (!tag) throw new NotFoundError('标签不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'taxonomy.tag.update',
      resourceType: 'tag',
      resourceId: id,
      metadata: { name: tag.name, slug: tag.slug, tokenId: actor.tokenId },
    });
    return jsonResponse({ tag }, context);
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
    if (!id) throw new NotFoundError('标签不存在');
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const existing = await service.getTagById(id);
    if (!existing) throw new NotFoundError('标签不存在');
    await service.deleteTag(id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'taxonomy.tag.delete',
      resourceType: 'tag',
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
