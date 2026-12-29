import type { ModelGateway } from '../providers/model-gateway';
import type { ResolvedModel } from '../types/provider';
import type { ToolRegistry } from '../tools/tool-registry';
import type { ToolExecutor } from '../tools/tool-executor';
import type { ToolGuard } from '../tools/tool-guard';
import type { PluginRegistry } from '../plugins/plugin-registry';
import type { RunPersistencePort } from '../types/agent';
import type { RunAbortRegistry } from '../runtime/agent-abort';

export interface AgentRuntimeDeps {
  gateway: ModelGateway;
  resolvedModel: ResolvedModel;
  toolRegistry: ToolRegistry;
  toolExecutor: ToolExecutor;
  toolGuard: ToolGuard;
  pluginRegistry: PluginRegistry;
  persistence?: RunPersistencePort;
  abortRegistry?: RunAbortRegistry;
}
