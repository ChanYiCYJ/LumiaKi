import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { PluginRepository } from '@/server/db/plugin-repository';
import { setPluginEnabled } from '@/server/services/plugin-service';
import { recordAudit } from '@/server/services/audit-helper';

export const POST: APIRoute = withAgentApi(
  {
    scope: 'plugins:manage',
    adminOnly: true,
    rateLimit: { scope: 'agent:plugins-write', limit: 60, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('缺少插件 id');
    const plugin = await setPluginEnabled(new PluginRepository(env.DB), id, false);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'plugin.disable',
      resourceType: 'plugin',
      resourceId: id,
      metadata: { enabled: false, tokenId: actor.tokenId },
    });
    return jsonResponse({ plugin }, context);
  },
);
