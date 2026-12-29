import type { APIRoute } from 'astro';
import { z } from 'zod';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { AuditRepository } from '@/server/db/audit-repository';
import { PluginRepository } from '@/server/db/plugin-repository';
import { registerDeclarativePlugin } from '@/server/services/plugin-service';
import { recordAudit } from '@/server/services/audit-helper';

const bodySchema = z.object({ manifest: z.unknown() }).strict();

export const POST: APIRoute = withAgentApi(
  {
    scope: 'plugins:manage',
    adminOnly: true,
    rateLimit: { scope: 'agent:plugins-declarative', limit: 30, windowSeconds: 300 },
  },
  async ({ context, actor, env }) => {
    const input = await parseAgentJsonBody(context.request, bodySchema);
    const result = await registerDeclarativePlugin(
      new PluginRepository(env.DB),
      input.manifest,
      actor.user.id,
    );
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'plugin.declarative.register',
      resourceType: 'plugin',
      resourceId: result.id,
      metadata: { source: 'declarative', tokenId: actor.tokenId },
    });
    return jsonResponse({ plugin: result }, context, { status: 201 });
  },
);
