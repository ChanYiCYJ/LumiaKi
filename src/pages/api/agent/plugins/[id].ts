import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { PluginRepository } from '@/server/db/plugin-repository';
import { PluginService, buildPluginRuntime } from '@/server/services/plugin-service';

export const GET: APIRoute = withAgentApi(
  { scope: 'site:read' },
  async ({ context, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('插件不存在');
    const runtime = await buildPluginRuntime(new PluginRepository(env.DB));
    const plugin = await new PluginService(runtime.pluginRegistry).getPlugin(id);
    if (!plugin) throw new NotFoundError('插件不存在');
    return jsonResponse({ plugin }, context);
  },
);
