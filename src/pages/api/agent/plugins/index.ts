import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { withAgentApi } from '@/server/http/agent-api';
import { PluginRepository } from '@/server/db/plugin-repository';
import { PluginService, buildPluginRuntime } from '@/server/services/plugin-service';

export const GET: APIRoute = withAgentApi(
  { scope: 'site:read' },
  async ({ context, env }) => {
    const runtime = await buildPluginRuntime(new PluginRepository(env.DB));
    const service = new PluginService(runtime.pluginRegistry);
    return jsonResponse({ plugins: await service.listPlugins() }, context);
  },
);
