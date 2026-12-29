import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { AuditRepository } from '@/server/db/audit-repository';
import { TaxonomyRepository } from '@/server/db/taxonomy-repository';
import { TaxonomyService } from '@/server/services/taxonomy-service';
import { recordAudit } from '@/server/services/audit-helper';
import { tagCreateSchema } from '@/server/validation/taxonomy';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:taxonomy-read', limit: 120, windowSeconds: 60 } },
  async ({ context, env }) => {
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    return jsonResponse({ tags: await service.listTags() }, context);
  },
);

export const POST: APIRoute = withAgentApi(
  {
    scope: 'taxonomy:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:taxonomy-write', limit: 60, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const input = await parseAgentJsonBody(context.request, tagCreateSchema);
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const tag = await service.createTag(input);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'taxonomy.tag.create',
      resourceType: 'tag',
      resourceId: tag.id,
      metadata: { name: tag.name, slug: tag.slug, tokenId: actor.tokenId },
    });
    return jsonResponse({ tag }, context, { status: 201 });
  },
);
