import { z } from 'zod';
import type { AgentPlugin, DeclarativePluginManifest } from '../types/plugin';
import { TOOL_PERMISSIONS, type ToolDefinition } from '../types/tool';
import type { PluginToolResolver } from './plugin-interface';
import type { PluginRegistry } from './plugin-registry';
import { validatePluginPermissions } from './plugin-permissions';

const slug = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[a-z][a-z0-9_-]*$/, '必须是字母开头的 slug');

export const declarativePluginManifestSchema = z.object({
  id: slug,
  name: z.string().trim().min(1).max(100),
  version: z.string().trim().min(1).max(30),
  description: z.string().trim().min(1).max(1_000),
  tools: z
    .array(
      z.object({
        name: z
          .string()
          .trim()
          .min(2)
          .max(60)
          .regex(/^[a-z][a-z0-9_]*$/, '工具别名必须是 lower_snake_case'),
        toolRef: z.string().trim().min(2).max(60),
        label: z.string().trim().max(80).optional(),
        description: z.string().trim().max(600).optional(),
      }),
    )
    .max(20)
    .default([]),
  promptLines: z.string().max(8_000).optional(),
  permissions: z.array(z.enum(TOOL_PERMISSIONS)).max(20),
  enabledByDefault: z.boolean().optional(),
});

export function parseDeclarativePluginManifest(input: unknown): DeclarativePluginManifest {
  const parsed = declarativePluginManifestSchema.parse(input);
  validatePluginPermissions(parsed.permissions);
  return parsed;
}

/**
 * Declarative plugins are manifests, not code. Their tools may only alias
 * trusted tools from the built-in catalog; no eval/new Function/dynamic import
 * is possible. This matches the first-phase security boundary.
 */
export function buildDeclarativePlugin(
  manifest: DeclarativePluginManifest,
  resolveTool: PluginToolResolver,
): AgentPlugin {
  const permissions = validatePluginPermissions(manifest.permissions);
  const seen = new Set<string>();
  const tools: ToolDefinition[] = manifest.tools.map((binding) => {
    if (seen.has(binding.name)) throw new Error(`声明式插件工具别名重复: ${binding.name}`);
    seen.add(binding.name);
    const source = resolveTool(binding.toolRef);
    if (!source) throw new Error(`声明式插件引用了未知工具: ${binding.toolRef}`);
    for (const permission of source.permissions) {
      if (!permissions.includes(permission)) {
        throw new Error(`声明式插件 ${manifest.id} 未声明工具 ${binding.name} 所需权限 ${permission}`);
      }
    }
    return {
      ...source,
      name: binding.name,
      label: binding.label ?? source.label,
      description: binding.description ?? source.description,
      pluginId: manifest.id,
      // Keep the original schema/risk/execute implementation. The alias only
      // renames and re-describes a vetted tool. Its risk can only be equal or
      // more restrictive because the execution stays the same.
      execute: async (input, ctx) => source.execute(input, ctx),
    };
  });

  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    priority: 500,
    builtin: false,
    permissions,
    tools,
    promptLines: manifest.promptLines ? () => manifest.promptLines ?? '' : undefined,
  };
}

/**
 * Loads trusted built-in plugins and declarative manifests. The manifest
 * registry is supplied by the application layer after reading D1; this loader
 * never executes stored source code.
 */
export class PluginLoader {
  constructor(
    private readonly registry: PluginRegistry,
    private readonly resolveTool: PluginToolResolver,
  ) {}

  async loadBuiltin(plugin: AgentPlugin, enabled = true): Promise<void> {
    if (!plugin.builtin) {
      throw new Error(`loadBuiltin 只接受 trusted builtin 插件: ${plugin.id}`);
    }
    await this.registry.register(plugin, { enabled });
  }

  async loadDeclarative(manifests: unknown[]): Promise<DeclarativePluginManifest[]> {
    const loaded: DeclarativePluginManifest[] = [];
    for (const raw of manifests) {
      const manifest = parseDeclarativePluginManifest(raw);
      const built = buildDeclarativePlugin(manifest, this.resolveTool);
      await this.registry.register(built, { enabled: manifest.enabledByDefault ?? true });
      loaded.push(manifest);
    }
    return loaded;
  }
}
