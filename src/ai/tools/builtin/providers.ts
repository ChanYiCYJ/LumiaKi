import { z } from 'zod';
import { providerUpsertSchema } from '../../providers/model-config';
import type { ToolDefinition } from '../../types/tool';
import { defineTool, errorResult, okResult } from '../tool-interface';
import { safeJson } from './shared';

const providerInputSchema = providerUpsertSchema.strict();

const listProviders = defineTool({
  name: 'list_providers',
  label: '列出模型 Provider',
  description:
    'List configured model providers and available models. Returns metadata and hasApiKey only; API key values never enter the model context. Admin-only.',
  pluginId: 'providers',
  inputSchema: z.object({}).strict(),
  risk: 'read',
  permissions: ['providers:manage'],
  ui: { type: 'json', title: 'Model providers' },
  execute: async (_input, ctx) => {
    const catalog = await ctx.services.providers.listCatalog();
    return okResult(
      safeJson({ providers: catalog.providers, models: catalog.models }, 40_000),
      catalog,
    );
  },
});

const saveProvider = defineTool({
  name: 'save_provider',
  label: '保存模型 Provider',
  description:
    'Create or update a Provider configuration (URL, secretName and models). API key values are never accepted or returned. HIGH RISK: requires explicit human approval.',
  pluginId: 'providers',
  inputSchema: providerInputSchema,
  risk: 'high_risk',
  permissions: ['providers:manage'],
  ui: { type: 'json', title: 'Saved provider' },
  execute: async (input, ctx) => {
    const provider = await ctx.services.providers.upsertProvider(input);
    return okResult(
      `Saved Provider "${provider.name}" (id=${provider.id}). ${
        provider.hasApiKey
          ? 'An API key is configured.'
          : `Configure an API key (Worker Secret ${provider.secretName} or the admin model panel) before using this provider.`
      }`,
      provider,
    );
  },
});

const toggleProvider = defineTool({
  name: 'toggle_provider',
  label: '启停模型 Provider',
  description:
    'Enable or disable an existing Provider by id. HIGH RISK: requires explicit human approval.',
  pluginId: 'providers',
  inputSchema: z
    .object({
      providerId: z.string().trim().min(1).max(80),
      enabled: z.boolean(),
    })
    .strict(),
  risk: 'high_risk',
  permissions: ['providers:manage'],
  ui: { type: 'json', title: 'Provider state' },
  execute: async (input, ctx) => {
    const changed = await ctx.services.providers.setEnabled(input.providerId, input.enabled);
    if (!changed) {
      return errorResult(
        'PROVIDER_NOT_FOUND',
        `Provider 不存在或无法修改: ${input.providerId}`,
      );
    }
    const provider = await ctx.services.providers.getProviderInfo(input.providerId);
    return okResult(
      `Provider "${input.providerId}" is now ${input.enabled ? 'enabled' : 'disabled'}.`,
      provider,
    );
  },
});

export function createProviderTools(): ToolDefinition[] {
  return [listProviders, saveProvider, toggleProvider];
}
