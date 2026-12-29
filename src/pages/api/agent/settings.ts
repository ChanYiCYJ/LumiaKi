import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { AuditRepository } from '@/server/db/audit-repository';
import { SiteSettingsRepository } from '@/server/db/site-settings-repository';
import { AdminSiteSettingsService } from '@/server/services/site-settings-service';
import { recordAudit } from '@/server/services/audit-helper';
import { sanitizeAgentSettingsPatch } from '@/server/validation/agent';
import { siteSettingsUpdateSchema } from '@/server/validation/settings';

export const GET: APIRoute = withAgentApi(
  { scope: 'site:read' },
  async ({ context, env }) => {
    const service = new AdminSiteSettingsService(new SiteSettingsRepository(env.DB), env);
    const result = await service.get();
    return jsonResponse(
      { settings: result.settings, siteNameSource: result.siteNameSource },
      context,
    );
  },
);

export const PUT: APIRoute = withAgentApi(
  {
    scope: 'site:write',
    adminOnly: true,
    editorOnly: true,
    rateLimit: { scope: 'agent:settings-write', limit: 30, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const input = await parseAgentJsonBody(context.request, siteSettingsUpdateSchema);
    const patch = sanitizeAgentSettingsPatch(input);
    const service = new AdminSiteSettingsService(new SiteSettingsRepository(env.DB), env);
    const settings = await service.save(patch, actor.user.id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'settings.update',
      resourceType: 'site_settings',
      metadata: { keys: Object.keys(patch), tokenId: actor.tokenId },
    });
    return jsonResponse({ settings }, context);
  },
);
