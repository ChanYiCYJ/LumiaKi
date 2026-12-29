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

const setPluginState = (enabled: boolean) =>
  defineTool({
    name: enabled ? 'enable_plugin' : 'disable_plugin',
    label: enabled ? '启用插件' : '停用插件',
    description: `${enabled ? 'Enable' : 'Disable'} a registered plugin by id. HIGH RISK: requires explicit human approval and takes effect on the next request.`,
    pluginId: 'plugins',
    inputSchema: z.object({ pluginId: z.string().trim().min(1).max(80) }).strict(),
    risk: 'high_risk',
    permissions: ['plugins:read', 'plugins:manage'],
    ui: { type: 'plugin-list', title: enabled ? 'Enabled plugin' : 'Disabled plugin' },
    execute: async (input, ctx) => {
      const plugin = await ctx.services.plugins.setEnabled(input.pluginId, enabled);
      if (!plugin) return errorResult('PLUGIN_NOT_FOUND', `插件不存在: ${input.pluginId}`);
      return okResult(
        `Plugin "${plugin.name}" is now ${plugin.enabled ? 'enabled' : 'disabled'} and will apply on the next request.`,
        plugin,
      );
    },
  });

const enablePlugin = setPluginState(true);
const disablePlugin = setPluginState(false);

const registerDeclarativePlugin = defineTool({
  name: 'register_declarative_plugin',
  label: '注册声明式插件',
  description:
    'Register a declarative Manifest that only aliases trusted built-in tools. No executable code is accepted. HIGH RISK: requires explicit human approval.',
  pluginId: 'plugins',
  inputSchema: z.object({ manifest: z.record(z.string(), z.unknown()) }).strict(),
  risk: 'high_risk',
  permissions: ['plugins:read', 'plugins:manage'],
  ui: { type: 'plugin-list', title: 'Registered declarative plugin' },
  execute: async (input, ctx) => {
    const result = await ctx.services.plugins.registerDeclarative(input.manifest, ctx.actor.id);
    return okResult(`Registered declarative plugin "${result.id}".`, result);
  },
});

export function createPluginTools(): ToolDefinition[] {
  return [
    listPlugins,
    getPluginInfo,
    enablePlugin,
    disablePlugin,
    registerDeclarativePlugin,
  ];
}
