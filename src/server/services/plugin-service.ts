import type { AgentPlugin } from '@/ai/types/plugin';
import type { PluginInfoRecord, PluginServicePort } from '@/ai/types/tool';
import { PluginRegistry } from '@/ai/plugins/plugin-registry';
import { buildDeclarativePlugin, parseDeclarativePluginManifest } from '@/ai/plugins/plugin-loader';
import { createBuiltinPlugins } from '@/ai/plugins/builtin';
import { ToolRegistry } from '@/ai/tools/tool-registry';
import type { PluginRepository } from '../db/plugin-repository';
import { NotFoundError, BadRequestError } from '../http/errors';

export interface PluginRuntime {
  toolRegistry: ToolRegistry;
  pluginRegistry: PluginRegistry;
}

/**
 * Builds a fresh per-request runtime from the trusted built-in plugins plus any
 * declarative manifests stored in D1. No stored code is evaluated.
 */
export async function buildPluginRuntime(repo: PluginRepository): Promise<PluginRuntime> {
  const builtins = createBuiltinPlugins();
  for (const plugin of builtins) {
    await repo.ensureBuiltin({
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
    });
  }
  const rows = await repo.list();
  const byId = new Map(rows.map((row) => [row.id, row]));
  const toolRegistry = new ToolRegistry();
  const pluginRegistry = new PluginRegistry({ toolRegistry });
  // The resolver catalog contains every trusted built-in tool, independent of
  // whether its owning plugin is currently enabled. Declarative manifests are
  // validated against this vetted catalog, never against arbitrary code.
  const catalog = new ToolRegistry();
  for (const plugin of builtins) {
    for (const tool of plugin.tools) catalog.register(tool);
  }

  for (const plugin of builtins) {
    const row = byId.get(plugin.id);
    await pluginRegistry.register(plugin, { enabled: row?.enabled ?? true });
  }

  for (const row of rows.filter((item) => item.source === 'declarative')) {
    try {
      const manifest = parseDeclarativePluginManifest(row.manifest);
      const plugin = buildDeclarativePlugin(manifest, (toolRef) => catalog.get(toolRef));
      await pluginRegistry.register(plugin, { enabled: row.enabled });
    } catch (error) {
      // A bad stored manifest must not take down all built-in AI features.
      console.error('[plugins] skipped invalid declarative plugin', {
        pluginId: row.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { toolRegistry, pluginRegistry };
}

export class PluginService implements PluginServicePort {
  constructor(
    private readonly registry: PluginRegistry,
    private readonly repo?: PluginRepository,
  ) {}

  async listPlugins(): Promise<PluginInfoRecord[]> {
    return this.registry.registrations().map((registration) => ({
      id: registration.id,
      name: registration.name,
      version: registration.version,
      description: registration.description,
      builtin: registration.builtin,
      enabled: registration.enabled,
      permissions: [...registration.permissions],
      toolNames: registration.toolNames,
    }));
  }

  async getPlugin(id: string): Promise<PluginInfoRecord | null> {
    const plugin = this.registry.get(id);
    if (!plugin) return null;
    return {
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      builtin: plugin.builtin,
      enabled: this.registry.isEnabled(plugin.id),
      permissions: [...plugin.permissions],
      toolNames: plugin.tools.map((tool) => tool.name),
    };
  }

  async setEnabled(id: string, enabled: boolean): Promise<PluginInfoRecord | null> {
    if (!this.repo) throw new Error('Plugin repository is required to change plugin state');
    await setPluginEnabled(this.repo, id, enabled);
    const runtime = await buildPluginRuntime(this.repo);
    return new PluginService(runtime.pluginRegistry).getPlugin(id);
  }

  async registerDeclarative(
    manifest: unknown,
    actorId: string,
  ): Promise<{ id: string; manifest: unknown }> {
    if (!this.repo) throw new Error('Plugin repository is required to register plugins');
    return registerDeclarativePlugin(this.repo, manifest, actorId);
  }
}

export async function setPluginEnabled(
  repo: PluginRepository,
  pluginId: string,
  enabled: boolean,
): Promise<{ id: string; enabled: boolean }> {
  // Ensure built-ins exist in D1 before toggling; ignore declarative IDs here.
  for (const plugin of createBuiltinPlugins()) {
    await repo.ensureBuiltin({
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
    });
  }
  const row = await repo.getById(pluginId);
  if (!row) throw new NotFoundError(`插件不存在: ${pluginId}`);
  await repo.setEnabled(pluginId, enabled);
  return { id: pluginId, enabled };
}

/**
 * Registers a declarative plugin manifest in D1. The manifest may only alias
 * tools from the trusted built-in catalog; it cannot contain executable code.
 */
export async function registerDeclarativePlugin(
  repo: PluginRepository,
  rawManifest: unknown,
  actorId: string,
): Promise<{ id: string; manifest: unknown }> {
  let manifest;
  try {
    manifest = parseDeclarativePluginManifest(rawManifest);
  } catch (error) {
    throw new BadRequestError(
      `声明式插件 Manifest 校验失败: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const builtins = createBuiltinPlugins();
  if (builtins.some((plugin) => plugin.id === manifest.id)) {
    throw new BadRequestError('声明式插件不能覆盖内置插件 id');
  }
  const catalog = new ToolRegistry();
  for (const plugin of builtins) for (const tool of plugin.tools) catalog.register(tool);
  for (const tool of catalog.list()) {
    if (manifest.tools.some((binding) => binding.name === tool.name)) {
      throw new BadRequestError(`声明式插件工具别名与内置工具冲突: ${tool.name}`);
    }
  }
  const stored = await repo.list();
  for (const row of stored) {
    if (row.source !== 'declarative' || row.id === manifest.id) continue;
    const tools = (row.manifest as { tools?: Array<{ name?: string }> })?.tools ?? [];
    for (const tool of tools) {
      if (tool.name && manifest.tools.some((binding) => binding.name === tool.name)) {
        throw new BadRequestError(`声明式插件工具别名冲突: ${tool.name}`);
      }
    }
  }
  // Validate references/permission declarations now, before persisting.
  buildDeclarativePlugin(manifest, (toolRef) => catalog.get(toolRef));
  await repo.upsertDeclarative({
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    enabled: manifest.enabledByDefault ?? true,
    manifest,
  });
  await repo.replacePermissions(manifest.id, manifest.permissions, actorId);
  return { id: manifest.id, manifest };
}

export type { AgentPlugin };
