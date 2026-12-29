import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { jsonResponse, parseJsonBody, requireAdmin, withApi } from '@/server/http/api';
import { BadRequestError, NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { ProviderRepository } from '@/server/db/provider-repository';
import { ProviderService } from '@/server/services/provider-service';
import { recordAudit } from '@/server/services/audit-helper';

const credentialSchema = z
  .object({
    apiKey: z.string().trim().min(8).max(512),
  })
  .strict();

function providerId(context: Parameters<APIRoute>[0]): string {
  const id = context.params.id?.trim();
  if (!id) throw new NotFoundError('Provider 不存在');
  return id;
}

export const PUT: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    if (getEnv().ENVIRONMENT === 'production' && context.url.protocol !== 'https:') {
      throw new BadRequestError('仅允许在 HTTPS 连接下保存 API Key');
    }
    const id = providerId(context);
    const input = await parseJsonBody(context.request, credentialSchema, 4 * 1024);
    const service = new ProviderService(getEnv(), new ProviderRepository(getEnv().DB));
    const provider = await service.setCredential(id, input.apiKey);
    await recordAudit(new AuditRepository(getEnv().DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'provider.credential.set',
      resourceType: 'model_provider',
      resourceId: id,
      metadata: {
        kind: provider.kind,
        secretName: provider.secretName,
        credentialSource: provider.credentialSource,
        storedCredentialStatus: provider.storedCredentialStatus,
      },
    });
    return jsonResponse({ provider }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'ai:provider-credential-write', limit: 20, windowSeconds: 300 },
  },
);

export const DELETE: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const id = providerId(context);
    const service = new ProviderService(getEnv(), new ProviderRepository(getEnv().DB));
    const provider = await service.removeCredential(id);
    await recordAudit(new AuditRepository(getEnv().DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'provider.credential.remove',
      resourceType: 'model_provider',
      resourceId: id,
      metadata: {
        kind: provider.kind,
        secretName: provider.secretName,
        credentialSource: provider.credentialSource,
      },
    });
    return jsonResponse({ provider }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'ai:provider-credential-write', limit: 20, windowSeconds: 300 },
  },
);
