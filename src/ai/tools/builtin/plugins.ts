import { z } from 'zod';
import type { ToolDefinition } from '../../types/tool';
import { defineTool, errorResult, okResult } from '../tool-interface';
import { safeJson } from './shared';

const listPlugins = defineTool({
  name: 'list_plugins',
  label: '列出插件',
  description: 'List registered Lumiaki Agent plugins, their enabled state, permissions and tools. Read-only.',
  pluginId: 'plugins',
  inputSchema: z.object({}).strict(),
  risk: 'read',
  permissions: ['plugins:read'],
  ui: { type: 'plugin-list', title: 'Plugins' },
  execute: async (_input, ctx) => {
    const plugins = await ctx.services.plugins.listPlugins();
    return okResult(safeJson({ plugins, count: plugins.length }), { plugins });
  },
});

const getPluginInfo = defineTool({
  name: 'get_plugin_info',
  label: '读取插件信息',
  description: 'Read details, permissions and registered tool names for one plugin. Read-only.',
  pluginId: 'plugins',
  inputSchema: z.object({ pluginId: z.string().trim().min(1).max(80) }).strict(),
  risk: 'read',
  permissions: ['plugins:read'],
  ui: { type: 'plugin-list', title: 'Plugin details' },
  execute: async (input, ctx) => {
    const plugin = await ctx.services.plugins.getPlugin(input.pluginId);
    if (!plugin) return errorResult('PLUGIN_NOT_FOUND', `插件不存在: ${input.pluginId}`);
    return okResult(safeJson(plugin), plugin);
  },
});

export function createPluginTools(): ToolDefinition[] {
  return [listPlugins, getPluginInfo];
}
