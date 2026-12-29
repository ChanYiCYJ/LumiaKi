import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAdmin } from '@/server/http/api';
import { PluginRepository } from '@/server/db/plugin-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { setPluginEnabled } from '@/server/services/plugin-service';
import { recordAudit } from '@/server/services/audit-helper';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new Error('缺少插件 id');
    const result = await setPluginEnabled(new PluginRepository(env.DB), id, true);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'plugin.enable',
      resourceType: 'plugin',
      resourceId: id,
      metadata: { enabled: true },
    });
    return jsonResponse({ plugin: result }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'plugins:write', limit: 60, windowSeconds: 60 },
  },
);
