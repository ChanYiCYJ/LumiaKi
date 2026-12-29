import type { AgentPlugin } from '../types/plugin';

export type PluginLifecycleState = 'unregistered' | 'registered' | 'enabled' | 'disabled' | 'disposed';

export interface PluginLifecycleTransition {
  pluginId: string;
  pluginName: string;
  from: PluginLifecycleState;
  to: PluginLifecycleState;
  at: number;
}

/**
 * Lifecycle hooks for trusted plugins. Registered plugins start in `registered`
 * and can move to enabled/disabled; disposal is terminal.
 */
export class PluginLifecycle {
  private readonly states = new Map<string, PluginLifecycleState>();
  private readonly transitions: PluginLifecycleTransition[] = [];
  private readonly onChange?: (transition: PluginLifecycleTransition) => void;

  constructor(onChange?: (transition: PluginLifecycleTransition) => void) {
    this.onChange = onChange;
  }

  stateOf(pluginId: string): PluginLifecycleState {
    return this.states.get(pluginId) ?? 'unregistered';
  }

  history(): readonly PluginLifecycleTransition[] {
    return this.transitions;
  }

  async register(plugin: AgentPlugin): Promise<void> {
    const current = this.stateOf(plugin.id);
    if (current !== 'unregistered') throw new Error(`插件已注册: ${plugin.id}`);
    this.transition(plugin, 'registered');
    await plugin.hooks?.onRegister?.({ pluginId: plugin.id });
  }

  async enable(plugin: AgentPlugin): Promise<void> {
    const current = this.stateOf(plugin.id);
    if (current === 'disposed') throw new Error(`插件已销毁: ${plugin.id}`);
    if (current === 'enabled') return;
    if (current === 'unregistered') await this.register(plugin);
    this.transition(plugin, 'enabled');
    await plugin.hooks?.onEnable?.({ pluginId: plugin.id });
  }

  async disable(plugin: AgentPlugin): Promise<void> {
    const current = this.stateOf(plugin.id);
    if (current === 'disposed') throw new Error(`插件已销毁: ${plugin.id}`);
    if (current === 'disabled') return;
    if (current === 'enabled') {
      await plugin.hooks?.onDisable?.({ pluginId: plugin.id });
    }
    this.transition(plugin, 'disabled');
  }

  async dispose(plugin: AgentPlugin): Promise<void> {
    const current = this.stateOf(plugin.id);
    if (current === 'disposed') return;
    if (current === 'enabled') await this.disable(plugin);
    this.transition(plugin, 'disposed');
  }

  private transition(plugin: AgentPlugin, to: PluginLifecycleState): void {
    const from = this.stateOf(plugin.id);
    this.states.set(plugin.id, to);
    const transition = {
      pluginId: plugin.id,
      pluginName: plugin.name,
      from,
      to,
      at: Date.now(),
    };
    this.transitions.push(transition);
    this.onChange?.(transition);
  }
}
