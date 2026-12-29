import { normalizeBaseUrl } from './model-config';
import type { ProviderConfig, ProviderKind } from '../types/provider';

function model(
  id: string,
  options: {
    label?: string;
    contextWindow: number;
    maxOutputTokens: number;
    temperature?: number;
    tools?: boolean;
    streaming?: boolean;
    vision?: boolean;
    enabled?: boolean;
  },
) {
  return {
    id,
    label: options.label ?? id,
    contextWindow: options.contextWindow,
    maxOutputTokens: options.maxOutputTokens,
    defaultTemperature: options.temperature ?? 0.7,
    capabilities: {
      streaming: options.streaming ?? true,
      tools: options.tools ?? true,
      vision: options.vision ?? false,
    },
    enabled: options.enabled ?? true,
  };
}

const openaiModels = [
  model('gpt-4.1', { contextWindow: 1_000_000, maxOutputTokens: 32_000, tools: true, vision: true }),
  model('gpt-4.1-mini', {
    contextWindow: 1_000_000,
    maxOutputTokens: 32_000,
    tools: true,
    vision: true,
  }),
  model('gpt-4o', { contextWindow: 128_000, maxOutputTokens: 16_384, tools: true, vision: true }),
  model('gpt-4o-mini', {
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    tools: true,
    vision: true,
  }),
];

const builtinProviders: ProviderConfig[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    secretName: 'OPENAI_API_KEY',
    enabled: true,
    builtin: true,
    models: openaiModels,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    kind: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    secretName: 'DEEPSEEK_API_KEY',
    enabled: true,
    builtin: true,
    models: [
      model('deepseek-chat', { contextWindow: 128_000, maxOutputTokens: 8_192 }),
      model('deepseek-reasoner', {
        contextWindow: 128_000,
        maxOutputTokens: 65_536,
        tools: false,
      }),
    ],
  },
  {
    id: 'kimi',
    name: 'Kimi / Moonshot',
    kind: 'kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    secretName: 'MOONSHOT_API_KEY',
    enabled: true,
    builtin: true,
    models: [
      model('moonshot-v1-8k', { contextWindow: 8_192, maxOutputTokens: 4_096 }),
      model('moonshot-v1-32k', { contextWindow: 32_768, maxOutputTokens: 4_096 }),
      model('moonshot-v1-128k', { contextWindow: 131_072, maxOutputTokens: 4_096 }),
    ],
  },
  {
    id: 'qwen',
    name: 'Qwen / DashScope',
    kind: 'qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    secretName: 'DASHSCOPE_API_KEY',
    enabled: true,
    builtin: true,
    models: [
      model('qwen-plus', { contextWindow: 131_072, maxOutputTokens: 8_192 }),
      model('qwen-max', { contextWindow: 32_768, maxOutputTokens: 8_192 }),
      model('qwen-turbo', { contextWindow: 131_072, maxOutputTokens: 8_192 }),
    ],
  },
  {
    id: 'glm',
    name: 'GLM / Zhipu',
    kind: 'glm',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    secretName: 'ZHIPU_API_KEY',
    enabled: true,
    builtin: true,
    models: [
      model('glm-4-plus', { contextWindow: 128_000, maxOutputTokens: 4_096 }),
      model('glm-4-flash', { contextWindow: 128_000, maxOutputTokens: 4_096 }),
    ],
  },
];

export function builtinProviderConfigs(): ProviderConfig[] {
  // Return fresh objects so request handlers cannot mutate module state.
  return builtinProviders.map((provider) => ({
    ...provider,
    models: provider.models.map((item) => ({
      ...item,
      capabilities: { ...item.capabilities },
    })),
  }));
}

export function providerKindLabel(kind: ProviderKind): string {
  switch (kind) {
    case 'openai':
      return 'OpenAI';
    case 'deepseek':
      return 'DeepSeek';
    case 'kimi':
      return 'Kimi';
    case 'qwen':
      return 'Qwen';
    case 'glm':
      return 'GLM';
    default:
      return 'OpenAI-compatible';
  }
}

export function mergeProviderConfigs(
  builtins: ProviderConfig[],
  overrides: ProviderConfig[],
): ProviderConfig[] {
  const byId = new Map<string, ProviderConfig>();
  for (const provider of builtins) {
    byId.set(provider.id, {
      ...provider,
      baseUrl: normalizeBaseUrl(provider.baseUrl),
      models: provider.models.map((item) => ({ ...item })),
    });
  }
  for (const override of overrides) {
    byId.set(override.id, {
      ...override,
      baseUrl: normalizeBaseUrl(override.baseUrl),
      models: override.models.map((item) => ({ ...item })),
    });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function createBuiltinProvider(id: string): ProviderConfig | null {
  return builtinProviders.find((provider) => provider.id === id) ?? null;
}
