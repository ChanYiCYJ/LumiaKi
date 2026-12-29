import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { withAgentApi } from '@/server/http/agent-api';
import { TaxonomyRepository } from '@/server/db/taxonomy-repository';
import { TaxonomyService } from '@/server/services/taxonomy-service';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:taxonomy-read', limit: 120, windowSeconds: 60 } },
  async ({ context, env }) => {
    const service = new TaxonomyService(new TaxonomyRepository(env.DB));
    const [categories, tags] = await Promise.all([service.listCategories(), service.listTags()]);
    return jsonResponse({ categories, tags }, context);
  },
);
