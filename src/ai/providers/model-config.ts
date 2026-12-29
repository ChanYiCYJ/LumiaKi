import { z } from 'zod';
import { PROVIDER_KINDS } from '../types/provider';

const idSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9._-]*$/i, '必须是以字母或数字开头的 slug');

export const modelConfigSchema = z.object({
  id: z.string().trim().min(1).max(160),
  label: z.string().trim().min(1).max(160),
  contextWindow: z.number().int().min(1024).max(4_000_000),
  maxOutputTokens: z.number().int().min(1).max(400_000),
  defaultTemperature: z.number().min(0).max(2),
  capabilities: z.object({
    streaming: z.boolean(),
    tools: z.boolean(),
    vision: z.boolean(),
  }),
  enabled: z.boolean().default(true),
});

export const providerConfigSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(120),
  kind: z.enum(PROVIDER_KINDS),
  baseUrl: z.string().trim().url(),
  secretName: z
    .string()
    .trim()
    .min(3)
    .max(80)
    .regex(/^[A-Z][A-Z0-9_]*$/, 'Worker Secret 名称必须是大写字母、数字和下划线'),
  enabled: z.boolean().default(true),
  builtin: z.boolean().default(false),
  models: z.array(modelConfigSchema).min(1).max(50),
});

export const providerUpsertSchema = providerConfigSchema
  .omit({ builtin: true })
  .extend({
    models: z.array(modelConfigSchema).min(1).max(50),
  });

export type ProviderConfigInput = z.input<typeof providerUpsertSchema>;
export type ProviderConfigParsed = z.output<typeof providerConfigSchema>;

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

const PRIVATE_IPV4 =
  /^(?:0\.|10\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|198\.(?:1[89])\.|2(?:2[4-9]|[3-5]\d)\.)/;

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }
  return PRIVATE_IPV4.test(host);
}

/**
 * Provider URLs are admin-controlled, but still untrusted input. In production
 * only HTTPS public hosts are allowed (blocks SSRF to metadata/private networks).
 * Local tests must opt in explicitly with ALLOW_INSECURE_PROVIDER_URLS=true.
 */
export function validateProviderBaseUrl(
  rawUrl: string,
  options: { allowInsecure?: boolean } = {},
): string {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error('Provider base URL 不是合法 URL');
  }
  if (url.username || url.password) {
    throw new Error('Provider base URL 不能包含用户名或密码');
  }
  if (url.protocol !== 'https:' && !(options.allowInsecure && url.protocol === 'http:')) {
    throw new Error('Provider base URL 必须使用 https://（本地测试可显式启用 ALLOW_INSECURE_PROVIDER_URLS）');
  }
  if (!options.allowInsecure && isPrivateHost(url.hostname)) {
    throw new Error('Provider base URL 不能指向 localhost、内网或链路本地地址');
  }
  return normalizeBaseUrl(url.toString());
}

export function resolveEnvSecret(
  env: Record<string, unknown>,
  secretName: string,
): string | undefined {
  const value = env[secretName];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

export function validateModelConfig(model: unknown): z.output<typeof modelConfigSchema> {
  return modelConfigSchema.parse(model);
}

export function safeParseProviderConfig(input: unknown) {
  return providerConfigSchema.safeParse(input);
}
