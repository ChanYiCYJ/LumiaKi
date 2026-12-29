import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAdmin, requireAuth } from '@/server/http/api';
import { AuditRepository } from '@/server/db/audit-repository';
import { SiteSettingsRepository } from '@/server/db/site-settings-repository';
import { AdminSiteSettingsService } from '@/server/services/site-settings-service';
import { recordAudit } from '@/server/services/audit-helper';
import { siteSettingsUpdateSchema } from '@/server/validation/settings';

function serviceFor(env: ReturnType<typeof getEnv>): AdminSiteSettingsService {
  return new AdminSiteSettingsService(new SiteSettingsRepository(env.DB), env);
}

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    requireAuth(rawAuth);
    const env = getEnv();
    const result = await serviceFor(env).get();
    return jsonResponse(
      {
        settings: result.settings,
        siteNameSource: result.siteNameSource,
      },
      context,
    );
  },
  { auth: 'required', csrf: false },
);

export const PUT: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const env = getEnv();
    const input = await parseJsonBody(context.request, siteSettingsUpdateSchema);
    const settings = await serviceFor(env).save(input, auth.user.id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'settings.update',
      resourceType: 'site_settings',
      metadata: { keys: Object.keys(input) },
    });
    return jsonResponse({ settings }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'settings:write', limit: 30, windowSeconds: 60 },
  },
);
