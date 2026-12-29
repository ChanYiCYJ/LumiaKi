import { AgentExecutor, type AgentExecutorDeps } from './agent-executor';

/**
 * Builds an isolated executor for a request/session. The caller injects all
 * external dependencies (gateway, tools, persistence ports, services).
 */
export function createAgentExecutor(deps: AgentExecutorDeps): AgentExecutor {
  return new AgentExecutor(deps);
}

export type { AgentExecutorDeps };
