import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { providerUpsertSchema } from '@/ai/providers/model-config';
import { AuditRepository } from '@/server/db/audit-repository';
import { ProviderRepository } from '@/server/db/provider-repository';
import { ProviderService } from '@/server/services/provider-service';
import { recordAudit } from '@/server/services/audit-helper';

const providerBodySchema = providerUpsertSchema.strict();

export const GET: APIRoute = withAgentApi(
  { scope: 'site:read', adminOnly: true },
  async ({ context, env }) => {
    const service = new ProviderService(env, new ProviderRepository(env.DB));
    const catalog = await service.listCatalog();
    return jsonResponse({ providers: catalog.providers, models: catalog.models }, context);
  },
);

export const POST: APIRoute = withAgentApi(
  {
    scope: 'providers:manage',
    adminOnly: true,
    rateLimit: { scope: 'agent:providers-write', limit: 30, windowSeconds: 300 },
  },
  async ({ context, actor, env }) => {
    const input = await parseAgentJsonBody(context.request, providerBodySchema);
    const service = new ProviderService(env, new ProviderRepository(env.DB));
    const provider = await service.upsertProvider(input);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'provider.upsert',
      resourceType: 'model_provider',
      resourceId: provider.id,
      metadata: {
        kind: provider.kind,
        baseUrl: provider.baseUrl,
        secretName: provider.secretName,
        enabled: provider.enabled,
        hasApiKey: provider.hasApiKey,
        tokenId: actor.tokenId,
      },
    });
    return jsonResponse({ provider }, context);
  },
);
