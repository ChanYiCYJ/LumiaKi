import type { ToolDefinition, ToolPermission } from '../types/tool';

export class ToolNameConflictError extends Error {
  constructor(name: string, existingPlugin: string, newPlugin: string) {
    super(`Tool name conflict: ${name} (${existingPlugin} vs ${newPlugin})`);
    this.name = 'ToolNameConflictError';
  }
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  register<TInput, TData>(tool: ToolDefinition<TInput, TData>): () => void {
    const existing = this.tools.get(tool.name);
    if (existing && existing.pluginId !== tool.pluginId) {
      throw new ToolNameConflictError(tool.name, existing.pluginId, tool.pluginId);
    }
    if (existing) {
      throw new Error(`Tool already registered: ${tool.name}`);
    }
    this.tools.set(tool.name, tool as ToolDefinition);
    return () => {
      const current = this.tools.get(tool.name);
      if (current === (tool as unknown as ToolDefinition)) this.tools.delete(tool.name);
    };
  }

  registerMany(tools: ToolDefinition[]): () => void {
    const disposers = tools.map((tool) => this.register(tool));
    return () => {
      for (const dispose of disposers.reverse()) dispose();
    };
  }

  unregister(name: string): boolean {
    return this.tools.delete(name);
  }

  unregisterByPlugin(pluginId: string): void {
    for (const [name, tool] of this.tools) {
      if (tool.pluginId === pluginId) this.tools.delete(name);
    }
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  list(): ToolDefinition[] {
    return [...this.tools.values()];
  }

  names(): string[] {
    return [...this.tools.keys()];
  }

  /** Build a new registry containing only the named tools (Studio allowlist). */
  filter(names: readonly string[]): ToolRegistry {
    const allowed = new Set(names);
    const scoped = new ToolRegistry();
    for (const tool of this.tools.values()) {
      if (allowed.has(tool.name)) scoped.register(tool);
    }
    return scoped;
  }

  get size(): number {
    return this.tools.size;
  }

  permissionsFor(names: string[]): ToolPermission[] {
    const permissions = new Set<ToolPermission>();
    for (const name of names) {
      for (const permission of this.tools.get(name)?.permissions ?? []) {
        permissions.add(permission);
      }
    }
    return [...permissions];
  }
}
