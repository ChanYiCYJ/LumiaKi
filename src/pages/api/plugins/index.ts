import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAuth } from '@/server/http/api';
import { PluginRepository } from '@/server/db/plugin-repository';
import { PluginService, buildPluginRuntime } from '@/server/services/plugin-service';

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    requireAuth(rawAuth);
    const env = getEnv();
    const runtime = await buildPluginRuntime(new PluginRepository(env.DB));
    const service = new PluginService(runtime.pluginRegistry);
    return jsonResponse({ plugins: await service.listPlugins() }, context);
  },
  { auth: 'required', csrf: false },
);
