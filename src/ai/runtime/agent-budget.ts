import type {
  AgentBudget,
  AgentFinalizeReason,
  AgentMode,
  BudgetSnapshot,
} from '../types/agent';
import type { ModelUsage } from '../types/provider';

/**
 * Single source of truth for execution budgets.
 * No individual tool or provider may hard-code its own limits.
 */
export const AGENT_BUDGETS: Readonly<Record<AgentMode, AgentBudget>> = Object.freeze({
  fast: Object.freeze({
    mode: 'fast',
    maxTurns: 8,
    maxToolCalls: 16,
    maxToolCallsPerTurn: 6,
    maxTotalTokens: 60_000,
    finalizeAtTurn: 7,
    finalizeAtToolCalls: 14,
    maxContextChars: 80_000,
  }),
  auto: Object.freeze({
    mode: 'auto',
    maxTurns: 24,
    maxToolCalls: 64,
    maxToolCallsPerTurn: 12,
    maxTotalTokens: 180_000,
    finalizeAtTurn: 22,
    finalizeAtToolCalls: 58,
    maxContextChars: 160_000,
  }),
  deep: Object.freeze({
    mode: 'deep',
    maxTurns: 40,
    maxToolCalls: 120,
    maxToolCallsPerTurn: 20,
    maxTotalTokens: 400_000,
    finalizeAtTurn: 38,
    finalizeAtToolCalls: 112,
    maxContextChars: 240_000,
  }),
});

const ZERO_USAGE: ModelUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  totalTokens: 0,
};

export function getAgentBudget(mode: AgentMode): AgentBudget {
  return AGENT_BUDGETS[mode];
}

export class BudgetTracker {
  readonly budget: AgentBudget;
  private turns = 0;
  private toolCalls = 0;
  private toolCallsThisTurn = 0;
  private usage: ModelUsage = { ...ZERO_USAGE };
  private finalizing = false;
  private finalizeReason: AgentFinalizeReason | undefined;

  constructor(mode: AgentMode) {
    this.budget = getAgentBudget(mode);
  }

  get mode(): AgentMode {
    return this.budget.mode;
  }

  get isFinalizing(): boolean {
    return this.finalizing;
  }

  get currentFinalizeReason(): AgentFinalizeReason | undefined {
    return this.finalizeReason;
  }

  get currentTurns(): number {
    return this.turns;
  }

  get currentToolCalls(): number {
    return this.toolCalls;
  }

  get currentTurnToolCalls(): number {
    return this.toolCallsThisTurn;
  }

  get currentUsage(): ModelUsage {
    return { ...this.usage };
  }

  /** Called once after a model turn and its tool results have completed. */
  recordTurn(): void {
    this.turns += 1;
    this.toolCallsThisTurn = 0;
  }

  recordToolCall(): void {
    this.toolCalls += 1;
    this.toolCallsThisTurn += 1;
  }

  addUsage(usage: Partial<ModelUsage>): void {
    this.usage.inputTokens += usage.inputTokens ?? 0;
    this.usage.outputTokens += usage.outputTokens ?? 0;
    this.usage.cacheReadTokens += usage.cacheReadTokens ?? 0;
    this.usage.totalTokens +=
      usage.totalTokens ?? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
    if (usage.reasoningTokens) {
      this.usage.reasoningTokens = (this.usage.reasoningTokens ?? 0) + usage.reasoningTokens;
    }
  }

  /** Hard budget checks applied before every tool call. */
  canCallTool(): { allowed: boolean; reason?: AgentFinalizeReason; message?: string } {
    if (this.finalizing) {
      return {
        allowed: false,
        reason: this.finalizeReason ?? 'finalize_turn',
        message: '已进入收尾阶段，请直接总结已有结果，不再调用工具。',
      };
    }
    if (this.turns >= this.budget.maxTurns) {
      return { allowed: false, reason: 'budget_turns', message: '已达到最大回合数。' };
    }
    if (this.toolCalls >= this.budget.maxToolCalls) {
      return {
        allowed: false,
        reason: 'budget_tool_calls',
        message: `工具调用已达上限（${this.budget.maxToolCalls} 次），请基于已获得的信息总结。`,
      };
    }
    if (this.toolCallsThisTurn >= this.budget.maxToolCallsPerTurn) {
      return {
        allowed: false,
        reason: 'finalize_tool_calls',
        message: `单回合工具调用已达上限（${this.budget.maxToolCallsPerTurn} 次），请先总结。`,
      };
    }
    if (this.usage.totalTokens >= this.budget.maxTotalTokens) {
      return {
        allowed: false,
        reason: 'budget_tokens',
        message: 'Token 预算已用尽，请基于已有信息总结。',
      };
    }
    return { allowed: true };
  }

  /**
   * Called when the runtime decides whether to offer tools for the next turn.
   * The agent should proactively enter a tool-less finalization turn before
   * the hard limits are reached.
   */
  needsFinalization(): { needed: boolean; reason?: AgentFinalizeReason; force?: boolean } {
    if (this.finalizing) {
      return { needed: true, reason: this.finalizeReason, force: true };
    }
    if (this.turns >= this.budget.maxTurns) {
      return { needed: true, reason: 'budget_turns', force: true };
    }
    if (this.toolCalls >= this.budget.maxToolCalls) {
      return { needed: true, reason: 'budget_tool_calls', force: true };
    }
    if (this.usage.totalTokens >= this.budget.maxTotalTokens) {
      return { needed: true, reason: 'budget_tokens', force: true };
    }
    if (this.turns >= this.budget.finalizeAtTurn) {
      return { needed: true, reason: 'finalize_turn' };
    }
    if (this.toolCalls >= this.budget.finalizeAtToolCalls) {
      return { needed: true, reason: 'finalize_tool_calls' };
    }
    return { needed: false };
  }

  beginFinalization(reason: AgentFinalizeReason): void {
    if (this.finalizing) return;
    this.finalizing = true;
    this.finalizeReason = reason;
  }

  snapshot(): BudgetSnapshot {
    const hard = this.hardLimitReason();
    return {
      turns: this.turns,
      toolCalls: this.toolCalls,
      usage: { ...this.usage },
      finalizing: this.finalizing,
      exhausted: hard !== undefined,
      ...(hard ? { reason: hard } : {}),
    };
  }

  hardLimitReason(): AgentFinalizeReason | undefined {
    if (this.turns >= this.budget.maxTurns) return 'budget_turns';
    if (this.toolCalls >= this.budget.maxToolCalls) return 'budget_tool_calls';
    if (this.usage.totalTokens >= this.budget.maxTotalTokens) return 'budget_tokens';
    return undefined;
  }

  remaining(): { turns: number; toolCalls: number; tokens: number } {
    return {
      turns: Math.max(0, this.budget.maxTurns - this.turns),
      toolCalls: Math.max(0, this.budget.maxToolCalls - this.toolCalls),
      tokens: Math.max(0, this.budget.maxTotalTokens - this.usage.totalTokens),
    };
  }
}
