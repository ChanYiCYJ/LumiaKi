import type { PromptSectionDefinition } from '../prompt-registry';

export const workflowSection: PromptSectionDefinition = {
  id: 'workflow',
  title: 'Working Method',
  priority: 30,
  render: (ctx) => {
    const modeLine =
      ctx.mode === 'fast'
        ? 'Mode: Fast. Answer directly, use only a few tool calls, and keep the result concise.'
        : ctx.mode === 'auto'
          ? 'Mode: Auto. Plan briefly, then use tools efficiently to complete the task before summarizing.'
          : 'Mode: Deep. Break complex work into a clear plan, use multiple tool calls where useful, verify facts, and produce a thorough result.';
    const plan = ctx.planHint ? `\nPlanner hint: ${ctx.planHint}` : '';
    const finalizing = ctx.finalizing
      ? '\nYou are in the finalization phase. Do not call more tools; synthesize the best complete answer from what you already have, including uncertainty and next steps.'
      : '';
    return [
      modeLine,
      'Start from known facts; use search/get tools to inspect real records before editing. Prefer creating a new draft over guessing an existing id.',
      'For multi-step tasks, keep a short internal plan and update it as you learn. Do not expose hidden chain-of-thought; give concise rationale and concrete results.',
      'Every mutation should return an id or draft reference. Include that reference in your final answer.',
      'If a publish, delete, or site-configuration call is awaiting approval, summarize exactly what will change and wait for the human decision; do not retry the same call without the approval.',
      'Before finishing, check that you addressed the user request and that any generated document is valid and complete.',
      `${plan}${finalizing}`,
    ].join('\n');
  },
};
