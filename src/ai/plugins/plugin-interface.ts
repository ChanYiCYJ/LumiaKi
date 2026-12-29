export type {
  AgentPlugin,
  DeclarativePluginManifest,
  PluginHookName,
  PluginHooks,
  PromptSectionContribution,
} from '../types/plugin';

import type { AgentPlugin } from '../types/plugin';
import type { ToolContext, ToolDefinition, ToolPermission } from '../types/tool';

export interface PluginRegistration {
  id: string;
  name: string;
  version: string;
  description: string;
  builtin: boolean;
  enabled: boolean;
  permissions: readonly ToolPermission[];
  toolNames: string[];
}

export interface PluginHookRuntime {
  beforeToolCall?(ctx: ToolContext, toolName: string): Promise<string | undefined> | string | undefined;
  afterToolCall?(ctx: ToolContext, toolName: string, ok: boolean): Promise<void> | void;
}

export type PluginSource = AgentPlugin | { manifest: unknown };

export type PluginToolResolver = (toolRef: string) => ToolDefinition | undefined;
