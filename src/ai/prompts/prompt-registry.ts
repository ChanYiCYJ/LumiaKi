import type { AgentMode } from '../types/agent';

export interface PromptBuildContext {
  mode: AgentMode;
  permission: 'read' | 'write';
  toolNames: string[];
  pluginPromptLines?: string;
  pluginSections?: Array<{ id: string; title: string; content: string }>;
  siteContext?: string;
  contentContext?: string;
  finalizing?: boolean;
  finalizeReason?: string;
  planHint?: string;
}

export interface PromptSectionDefinition {
  id: string;
  title: string;
  priority: number;
  render(ctx: PromptBuildContext): string;
}

/**
 * Dynamic system prompt assembly. Sections are ordered by priority and can be
 * contributed by tools/plugins without modifying the runtime.
 */
export class PromptRegistry {
  private readonly sections = new Map<string, PromptSectionDefinition>();

  register(section: PromptSectionDefinition): () => void {
    if (this.sections.has(section.id)) {
      throw new Error(`Prompt section already registered: ${section.id}`);
    }
    this.sections.set(section.id, section);
    return () => this.sections.delete(section.id);
  }

  registerMany(sections: PromptSectionDefinition[]): () => void {
    const disposers = sections.map((section) => this.register(section));
    return () => {
      for (const dispose of disposers.reverse()) dispose();
    };
  }

  list(): PromptSectionDefinition[] {
    return [...this.sections.values()].sort(
      (a, b) => a.priority - b.priority || a.id.localeCompare(b.id),
    );
  }

  build(ctx: PromptBuildContext): string {
    const parts: string[] = [];
    for (const section of this.list()) {
      const content = section.render(ctx).trim();
      if (content) parts.push(`## ${section.title}\n${content}`);
    }
    return parts.join('\n\n');
  }
}
