export interface SiteContextData {
  siteName?: unknown;
  siteUrl?: unknown;
  description?: unknown;
  timezone?: unknown;
  language?: unknown;
  [key: string]: unknown;
}

const MAX_VALUE_CHARS = 400;

function safeScalar(value: unknown): string | undefined {
  if (typeof value === 'string') {
    let cleaned = '';
    for (const char of value) {
      const code = char.codePointAt(0) ?? 0;
      cleaned += code < 0x20 || code === 0x7f ? ' ' : char;
    }
    const trimmed = cleaned.trim();
    if (!trimmed) return undefined;
    return trimmed.length > MAX_VALUE_CHARS
      ? `${trimmed.slice(0, MAX_VALUE_CHARS)}…`
      : trimmed;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

const ALLOWED_KEYS = [
  'siteName',
  'siteUrl',
  'description',
  'timezone',
  'language',
  'authorName',
  'defaultTheme',
] as const;

/**
 * Formats only a small allowlist of site settings. Everything is treated as
 * untrusted data; secrets and arbitrary settings never enter the prompt.
 */
export function formatSiteContext(data: SiteContextData | null | undefined): string {
  if (!data) return '';
  const lines: string[] = [];
  for (const key of ALLOWED_KEYS) {
    const value = safeScalar(data[key]);
    if (value) lines.push(`${key}: ${value}`);
  }
  return lines.join('\n');
}

export function sanitizeSitePatch(patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (/(secret|token|password|api.?key)/i.test(key)) {
      throw new Error(`站点配置不允许通过 AI 修改敏感字段: ${key}`);
    }
    if (typeof value === 'string') {
      if (value.length > 20_000) throw new Error(`站点配置字段过长: ${key}`);
      out[key] = value;
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      out[key] = value;
    } else if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
      out[key] = value.slice(0, 100).map((item) => String(item).slice(0, 1_000));
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = JSON.parse(JSON.stringify(value));
    }
  }
  return out;
}
