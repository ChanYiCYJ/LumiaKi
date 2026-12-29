import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { AuditRepository } from '@/server/db/audit-repository';
import { TaxonomyRepository } from '@/server/db/taxonomy-repository';
import { TaxonomyService } from '@/server/services/taxonomy-service';
import { recordAudit } from '@/server/services/audit-helper';
import { categoryCreateSchema } from '@/server/validation/taxonomy';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:taxonomy-read', limit: 120, windowSeconds: 60 } },
  async ({ context, env }) => {
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    return jsonResponse({ categories: await service.listCategories() }, context);
  },
);

export const POST: APIRoute = withAgentApi(
  {
    scope: 'taxonomy:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:taxonomy-write', limit: 60, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const input = await parseAgentJsonBody(context.request, categoryCreateSchema);
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const category = await service.createCategory(input);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'taxonomy.category.create',
      resourceType: 'category',
      resourceId: category.id,
      metadata: { name: category.name, slug: category.slug, tokenId: actor.tokenId },
    });
    return jsonResponse({ category }, context, { status: 201 });
  },
);
