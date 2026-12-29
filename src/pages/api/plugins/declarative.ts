import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAdmin } from '@/server/http/api';
import { PluginRepository } from '@/server/db/plugin-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { registerDeclarativePlugin } from '@/server/services/plugin-service';
import { recordAudit } from '@/server/services/audit-helper';
import { z } from 'zod';

const bodySchema = z.object({ manifest: z.unknown() }).strict();

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const env = getEnv();
    const input = await parseJsonBody(context.request, bodySchema);
    const result = await registerDeclarativePlugin(
      new PluginRepository(env.DB),
      input.manifest,
      auth.user.id,
    );
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'plugin.declarative.register',
      resourceType: 'plugin',
      resourceId: result.id,
      metadata: { source: 'declarative' },
    });
    return jsonResponse({ plugin: result }, context, { status: 201 });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'plugins:write', limit: 30, windowSeconds: 300 },
  },
);
