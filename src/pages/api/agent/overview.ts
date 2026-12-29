import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentQuery, withAgentApi } from '@/server/http/agent-api';
import { PostRepository } from '@/server/db/post-repository';
import { TaxonomyRepository } from '@/server/db/taxonomy-repository';
import { MediaRepository } from '@/server/db/media-repository';
import { ContentInsightsService } from '@/server/services/content-insights-service';
import { agentOverviewQuerySchema } from '@/server/validation/agent';
import { isMultilingualEnabled } from '@/server/services/public-site-config';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read' },
  async ({ context, env }) => {
    const query = await parseAgentQuery(context.url, agentOverviewQuerySchema);
    const service = new ContentInsightsService(
      new PostRepository(env.DB),
      new TaxonomyRepository(env.DB),
      new MediaRepository(env.DB),
    );
    return jsonResponse(
      {
        overview: await service.getBlogOverview({ days: query.days }),
        multilingualEnabled: await isMultilingualEnabled(env),
      },
      context,
    );
  },
);
