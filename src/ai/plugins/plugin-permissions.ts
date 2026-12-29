import type { AgentPlugin } from '../types/plugin';
import { TOOL_PERMISSIONS, type ToolPermission } from '../types/tool';

const ALLOWED_PERMISSIONS = new Set<string>(TOOL_PERMISSIONS);

export function validatePluginPermissions(permissions: readonly string[]): ToolPermission[] {
  const out: ToolPermission[] = [];
  for (const permission of permissions) {
    if (!ALLOWED_PERMISSIONS.has(permission)) {
      throw new Error(`未知插件权限: ${permission}`);
    }
    if (!out.includes(permission as ToolPermission)) out.push(permission as ToolPermission);
  }
  return out;
}

export function validatePluginSettings(
  plugin: Pick<AgentPlugin, 'id' | 'settingsSchema'>,
  settings: unknown,
): unknown {
  if (!plugin.settingsSchema) {
    if (settings !== undefined && settings !== null && typeof settings === 'object') {
      const keys = Object.keys(settings as Record<string, unknown>);
      if (keys.length > 0) {
        throw new Error(`插件 ${plugin.id} 未声明 settings schema`);
      }
    }
    return {};
  }
  return plugin.settingsSchema.parse(settings ?? {});
}

export function requiredPermissionsForTools(tools: Array<{ permissions: readonly ToolPermission[] }>): ToolPermission[] {
  const out = new Set<ToolPermission>();
  for (const tool of tools) for (const permission of tool.permissions) out.add(permission);
  return [...out];
}
