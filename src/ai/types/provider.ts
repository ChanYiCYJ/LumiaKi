export const PROVIDER_KINDS = [
  'openai',
  'deepseek',
  'kimi',
  'qwen',
  'glm',
  'openai-compatible',
] as const;

export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export interface ModelCapabilities {
  streaming: boolean;
  tools: boolean;
  vision: boolean;
}

export interface ModelConfig {
  id: string;
  label: string;
  contextWindow: number;
  maxOutputTokens: number;
  defaultTemperature: number;
  capabilities: ModelCapabilities;
  enabled: boolean;
}

/**
 * Durable, non-secret provider configuration.
 *
 * `secretName` is the NAME of a Worker secret / `.dev.vars` entry. The value is
 * resolved inside the Worker and never written to D1 or returned to a browser.
 */
export interface ProviderConfig {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  secretName: string;
  enabled: boolean;
  builtin: boolean;
  models: ModelConfig[];
}

export interface ResolvedModel {
  provider: {
    id: string;
    name: string;
    kind: ProviderKind;
    baseUrl: string;
  };
  model: ModelConfig;
  apiKey: string;
}

export interface ModelSelection {
  providerId?: string;
  modelId?: string;
}

export interface AvailableModelInfo {
  providerId: string;
  providerName: string;
  kind: ProviderKind;
  modelId: string;
  label: string;
  contextWindow: number;
  maxOutputTokens: number;
  capabilities: ModelCapabilities;
  available: boolean;
  unavailableReason?: string;
}

export interface ProviderInfo {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  secretName: string;
  enabled: boolean;
  builtin: boolean;
  hasApiKey: boolean;
  /** Where the effective key came from. Never contains key material. */
  credentialSource?: 'environment' | 'database' | 'none';
  /** Status of an optional key encrypted in the application database. */
  storedCredentialStatus?: 'none' | 'active' | 'locked' | 'stale';
  models: ModelConfig[];
  unavailableReason?: string;
}

export type ModelToolCall = {
  id: string;
  name: string;
  arguments: string;
};

export type ChatCompletionMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      toolCalls?: ModelToolCall[];
    }
  | { role: 'tool'; content: string; toolCallId: string; name?: string };

export type ModelToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
}

export type GatewayStreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'thinking_delta'; text: string }
  | {
      type: 'tool_call_delta';
      index: number;
      id?: string;
      name?: string;
      argumentsDelta: string;
    }
  | { type: 'usage'; usage: ModelUsage }
  | { type: 'finish'; finishReason: string | null }
  | { type: 'done' };

export interface GatewayStreamRequest {
  selection?: ModelSelection;
  messages: ChatCompletionMessage[];
  tools?: ModelToolDefinition[];
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}
