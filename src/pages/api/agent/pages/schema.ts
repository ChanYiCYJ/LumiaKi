import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { withAgentApi } from '@/server/http/agent-api';
import { PageRepository } from '@/server/db/page-repository';
import { PageService } from '@/server/services/page-service';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:pages-read', limit: 120, windowSeconds: 60 } },
  async ({ context, env }) => {
    const service = new PageService(new PageRepository(env.DB), getDocumentCodec());
    const spec = await service.getPageSchemaSpec();
    return jsonResponse(spec, context);
  },
);
