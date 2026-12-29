import type { ZodObject, ZodRawShape } from 'zod';
import type { ToolContext, ToolDefinition, ToolPermission, ToolViewDescriptor } from './tool';

export type PluginHookName = 'onRegister' | 'onEnable' | 'onDisable' | 'beforeToolCall' | 'afterToolCall';

export interface PromptSectionContribution {
  id: string;
  title: string;
  content: string;
  priority?: number;
}

export interface PluginHooks {
  onRegister?: (ctx: { pluginId: string }) => void | Promise<void>;
  onEnable?: (ctx: { pluginId: string }) => void | Promise<void>;
  onDisable?: (ctx: { pluginId: string }) => void | Promise<void>;
  beforeToolCall?: (
    ctx: { toolName: string; toolContext: ToolContext },
  ) => void | string | Promise<void | string>;
  afterToolCall?: (
    ctx: { toolName: string; toolContext: ToolContext; ok: boolean },
  ) => void | Promise<void>;
}

/**
 * Trusted built-in plugin contract.
 *
 * Phase 1 only accepts plugins compiled into the Worker (or parsed declarative
 * manifests that select existing safe tools). There is intentionally no field
 * for source code, eval, or dynamic imports.
 */
export interface AgentPlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  priority: number;
  builtin: boolean;
  permissions: readonly ToolPermission[];
  settingsSchema?: ZodObject<ZodRawShape>;
  tools: ToolDefinition[];
  promptLines?: () => string;
  systemSection?: () => PromptSectionContribution | PromptSectionContribution[] | null;
  guard?: (ctx: ToolContext, toolName: string) => string | undefined;
  ui?: {
    toolViews?: Record<string, ToolViewDescriptor>;
  };
  hooks?: PluginHooks;
}

/**
 * Safe declarative plugin manifest. It cannot introduce executable code; it can
 * only select a whitelisted set of already-registered built-in tools and add
 * prompt text. It is validated with Zod before being registered.
 */
export interface DeclarativePluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  /**
   * Safe aliases over tools from the trusted built-in catalog. A manifest can
   * expose a narrower/renamed tool but cannot provide executable code.
   */
  tools: Array<{
    name: string;
    toolRef: string;
    label?: string;
    description?: string;
  }>;
  promptLines?: string;
  permissions: ToolPermission[];
  enabledByDefault?: boolean;
}
