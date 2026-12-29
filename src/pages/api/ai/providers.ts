import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import {
  withApi,
  jsonResponse,
  requireAdmin,
} from '@/server/http/api';
import { readOptionalJson } from '@/server/http/api';
import { ProviderRepository } from '@/server/db/provider-repository';
import { ProviderService } from '@/server/services/provider-service';
import { AuditRepository } from '@/server/db/audit-repository';
import { recordAudit } from '@/server/services/audit-helper';

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    requireAdmin(rawAuth);
    const env = getEnv();
    const service = new ProviderService(env, new ProviderRepository(env.DB));
    return jsonResponse(
      {
        providers: await service.listProviderInfos(),
        keyStorage: service.credentialStorageStatus(),
      },
      context,
    );
  },
  { auth: 'required', csrf: false },
);

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const env = getEnv();
    const raw = await readOptionalJson(context.request);
    const service = new ProviderService(env, new ProviderRepository(env.DB));
    const provider = await service.upsertProvider(raw);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'provider.upsert',
      resourceType: 'model_provider',
      resourceId: provider.id,
      metadata: {
        kind: provider.kind,
        baseUrl: provider.baseUrl,
        secretName: provider.secretName,
        enabled: provider.enabled,
        hasApiKey: provider.hasApiKey,
      },
    });
    return jsonResponse({ provider }, context, { status: 200 });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'ai:provider-write', limit: 30, windowSeconds: 300 },
  },
);
