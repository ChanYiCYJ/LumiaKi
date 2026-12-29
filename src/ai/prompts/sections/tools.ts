import type { PromptSectionDefinition } from '../prompt-registry';

export const toolsSection: PromptSectionDefinition = {
  id: 'tools',
  title: 'Tools',
  priority: 40,
  render: (ctx) =>
    [
      'Use the declared tools through native function calling. Do not imitate a tool call in plain text.',
      'Read tools may be called freely. Write tools create drafts; return their draft ids to the user.',
      'High-risk tools are blocked until a human approves the exact pending action. If you receive an approval_required block, stop and tell the user which action needs confirmation.',
      ctx.pluginPromptLines?.trim() ? ctx.pluginPromptLines.trim() : '',
      ctx.toolNames.length > 0
        ? `Currently available tool names: ${ctx.toolNames.join(', ')}`
        : 'No tools are available in this phase.',
    ]
      .filter(Boolean)
      .join('\n'),
};

export const pluginSectionsPrompt: PromptSectionDefinition = {
  id: 'plugin-sections',
  title: 'Plugin Guidance',
  priority: 45,
  render: (ctx) => {
    if (!ctx.pluginSections?.length) return '';
    return ctx.pluginSections
      .map((section) => `### ${section.title}\n${section.content.trim()}`)
      .join('\n\n');
  },
};
