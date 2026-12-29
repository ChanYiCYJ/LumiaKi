import type { AgentBudget, AgentMode, AgentPermission } from '../types/agent';
import { getAgentBudget } from '../runtime/agent-budget';

export interface AgentPlan {
  mode: AgentMode;
  budget: AgentBudget;
  planHint: string;
  permission: AgentPermission;
}

/**
 * Fast/Auto/Deep planning policy. Auto and Deep add explicit planning guidance;
 * the runtime also enforces proactive finalization from the same budget table.
 */
export class AgentPlanner {
  plan(input: { mode: AgentMode; permission: AgentPermission; userMessage: string }): AgentPlan {
    const budget = getAgentBudget(input.mode);
    const planHint =
      input.mode === 'fast'
        ? 'Keep the plan to at most two steps and answer with minimal tool calls.'
        : input.mode === 'auto'
          ? 'Plan: (1) identify what real records are needed, (2) call the relevant read/write tools, (3) verify the returned ids/results, (4) summarize the outcome and anything awaiting approval.'
          : 'Plan: (1) restate the deliverable, (2) gather all relevant content/pages/site data, (3) break larger work into sequential tool calls, (4) cross-check consistency across records, (5) deliver a complete result with draft ids and open items.';
    return {
      mode: input.mode,
      budget,
      planHint,
      permission: input.permission,
    };
  }
}
