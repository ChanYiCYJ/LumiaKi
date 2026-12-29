import type { AgentPlugin } from '../types/plugin';
import type { ToolContext, ToolDefinition } from '../types/tool';
import type { PluginLifecycleState } from './plugin-lifecycle';
import { PluginLifecycle } from './plugin-lifecycle';
import { validatePluginPermissions } from './plugin-permissions';
import type { PluginRegistration } from './plugin-interface';
import type { ToolRegistry } from '../tools/tool-registry';
import type { PromptSectionContribution } from '../types/plugin';

export interface PluginRegistryOptions {
  toolRegistry: ToolRegistry;
  lifecycle?: PluginLifecycle;
}

/**
 * Registry for trusted plugins. Only enabled plugins contribute tools, prompt
 * sections and guards. Enabling/disabling is reversible and updates the shared
 * ToolRegistry atomically from the caller's point of view.
 */
export class PluginRegistry {
  private readonly plugins = new Map<string, AgentPlugin>();
  private readonly toolRegistry: ToolRegistry;
  private readonly lifecycle: PluginLifecycle;

  constructor(options: PluginRegistryOptions) {
    this.toolRegistry = options.toolRegistry;
    this.lifecycle = options.lifecycle ?? new PluginLifecycle();
  }

  async register(plugin: AgentPlugin, options: { enabled?: boolean } = {}): Promise<() => Promise<void>> {
    if (this.plugins.has(plugin.id)) throw new Error(`插件 id 重复: ${plugin.id}`);
    if (!/^[a-z][a-z0-9_-]{1,63}$/i.test(plugin.id)) throw new Error(`非法插件 id: ${plugin.id}`);
    const permissions = validatePluginPermissions(plugin.permissions);
    for (const tool of plugin.tools) {
      if (tool.pluginId !== plugin.id) {
        throw new Error(`插件 ${plugin.id} 的工具 ${tool.name} 必须声明同一个 pluginId`);
      }
      for (const permission of tool.permissions) {
        if (!permissions.includes(permission)) {
          throw new Error(`插件 ${plugin.id} 的工具 ${tool.name} 使用了未声明的权限 ${permission}`);
        }
      }
    }
    const normalized = { ...plugin, permissions };
    this.plugins.set(plugin.id, normalized);
    await this.lifecycle.register(normalized);
    if (options.enabled ?? true) {
      try {
        await this.activate(normalized);
      } catch (error) {
        this.plugins.delete(plugin.id);
        await this.lifecycle.dispose(normalized);
        throw error;
      }
    }
    return async () => {
      await this.unregister(plugin.id);
    };
  }

  async unregister(pluginId: string): Promise<void> {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) return;
    if (this.lifecycle.stateOf(pluginId) === 'enabled') {
      this.toolRegistry.unregisterByPlugin(pluginId);
    }
    await this.lifecycle.dispose(plugin);
    this.plugins.delete(pluginId);
  }

  async setEnabled(pluginId: string, enabled: boolean): Promise<PluginRegistration> {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) throw new Error(`插件不存在: ${pluginId}`);
    if (enabled) await this.activate(plugin);
    else await this.deactivate(plugin);
    return this.describe(plugin);
  }

  isEnabled(pluginId: string): boolean {
    return this.lifecycle.stateOf(pluginId) === 'enabled';
  }

  get pluginLifecycle(): PluginLifecycle {
    return this.lifecycle;
  }

  stateOf(pluginId: string): PluginLifecycleState {
    return this.lifecycle.stateOf(pluginId);
  }

  get(id: string): AgentPlugin | undefined {
    return this.plugins.get(id);
  }

  list(): AgentPlugin[] {
    return [...this.plugins.values()].sort(
      (a, b) => a.priority - b.priority || a.id.localeCompare(b.id),
    );
  }

  enabledPlugins(): AgentPlugin[] {
    return this.list().filter((plugin) => this.isEnabled(plugin.id));
  }

  describe(plugin: AgentPlugin): PluginRegistration {
    return {
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      builtin: plugin.builtin,
      enabled: this.isEnabled(plugin.id),
      permissions: [...plugin.permissions],
      toolNames: plugin.tools.map((tool) => tool.name),
    };
  }

  registrations(): PluginRegistration[] {
    return this.list().map((plugin) => this.describe(plugin));
  }

  enabledTools(): ToolDefinition[] {
    return this.enabledPlugins().flatMap((plugin) => plugin.tools);
  }

  toolNames(): string[] {
    return this.enabledTools().map((tool) => tool.name);
  }

  promptLines(): string {
    return this.enabledPlugins()
      .map((plugin) => plugin.promptLines?.().trim() ?? '')
      .filter(Boolean)
      .join('\n\n');
  }

  systemSections(): PromptSectionContribution[] {
    const out: PromptSectionContribution[] = [];
    for (const plugin of this.enabledPlugins()) {
      const section = plugin.systemSection?.();
      if (!section) continue;
      if (Array.isArray(section)) out.push(...section);
      else out.push(section);
    }
    return out;
  }

  /** Returns a human-readable block reason, or undefined when allowed. */
  guard(ctx: ToolContext, toolName: string): string | undefined {
    const tool = this.toolRegistry.get(toolName);
    if (!tool) return undefined;
    const plugin = this.plugins.get(tool.pluginId);
    if (!plugin) return '工具所属插件不存在。';
    if (!this.isEnabled(plugin.id)) return `插件 ${plugin.id} 当前已禁用。`;
    return plugin.guard?.(ctx, toolName);
  }

  async runBeforeToolCall(ctx: ToolContext, toolName: string): Promise<string | undefined> {
    const tool = this.toolRegistry.get(toolName);
    const plugin = tool ? this.plugins.get(tool.pluginId) : undefined;
    if (!plugin || !this.isEnabled(plugin.id)) return '工具所属插件当前不可用。';
    const result = await plugin.hooks?.beforeToolCall?.({
      toolName,
      toolContext: ctx,
    });
    if (typeof result === 'string' && result.trim()) return result.trim();
    return undefined;
  }

  async runAfterToolCall(ctx: ToolContext, toolName: string, ok: boolean): Promise<void> {
    const tool = this.toolRegistry.get(toolName);
    const plugin = tool ? this.plugins.get(tool.pluginId) : undefined;
    if (!plugin || !this.isEnabled(plugin.id)) return;
    await plugin.hooks?.afterToolCall?.({ toolName, toolContext: ctx, ok });
  }

  uiForTool(toolName: string) {
    const tool = this.toolRegistry.get(toolName);
    if (!tool) return undefined;
    const plugin = this.plugins.get(tool.pluginId);
    return tool.ui ?? plugin?.ui?.toolViews?.[toolName];
  }

  private async activate(plugin: AgentPlugin): Promise<void> {
    if (this.isEnabled(plugin.id)) return;
    const registered: ToolDefinition[] = [];
    try {
      for (const tool of plugin.tools) {
        this.toolRegistry.register(tool);
        registered.push(tool);
      }
      await this.lifecycle.enable(plugin);
    } catch (error) {
      for (const tool of registered) this.toolRegistry.unregister(tool.name);
      throw error;
    }
  }

  private async deactivate(plugin: AgentPlugin): Promise<void> {
    if (!this.isEnabled(plugin.id)) return;
    await this.lifecycle.disable(plugin);
    this.toolRegistry.unregisterByPlugin(plugin.id);
  }
}
