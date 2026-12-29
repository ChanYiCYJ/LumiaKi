import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { ForbiddenError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { TaxonomyRepository } from '@/server/db/taxonomy-repository';
import { TaxonomyService } from '@/server/services/taxonomy-service';
import { recordAudit } from '@/server/services/audit-helper';
import { tagCreateSchema } from '@/server/validation/taxonomy';

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    requireAuth(rawAuth);
    const env = getEnv();
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    return jsonResponse({ tags: await service.listTags() }, context);
  },
  { auth: 'required', csrf: false },
);

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能修改标签');
    const env = getEnv();
    const input = await parseJsonBody(context.request, tagCreateSchema);
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const tag = await service.createTag(input);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'taxonomy.tag.create',
      resourceType: 'tag',
      resourceId: tag.id,
      metadata: { name: tag.name, slug: tag.slug },
    });
    return jsonResponse({ tag }, context, { status: 201 });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'taxonomy:write', limit: 60, windowSeconds: 60 },
  },
);
