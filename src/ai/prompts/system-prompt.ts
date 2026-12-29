import { PromptRegistry } from './prompt-registry';
import { identitySection } from './sections/identity';
import { safetySection } from './sections/safety';
import { toolsSection } from './sections/tools';
import { pluginSectionsPrompt } from './sections/tools';
import { untrustedDataSection } from './sections/untrusted-data';
import { workflowSection } from './sections/workflow';

export function createDefaultPromptRegistry(): PromptRegistry {
  const registry = new PromptRegistry();
  registry.registerMany([
    identitySection,
    safetySection,
    workflowSection,
    toolsSection,
    pluginSectionsPrompt,
    untrustedDataSection,
  ]);
  return registry;
}

export { PromptRegistry } from './prompt-registry';
export type {
  PromptBuildContext,
  PromptSectionDefinition,
} from './prompt-registry';
