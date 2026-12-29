/**
 * Optional Gitalk comment configuration.
 *
 * Gitalk is a client-side GitHub Issues widget. Its OAuth application values
 * are intentionally delivered to the browser by Gitalk itself (including the
 * client secret used for GitHub's public API basic-auth requests), so these
 * values are not secrets in the Worker sense. Keep provider/LLM secrets out of
 * this configuration and use a dedicated GitHub OAuth App for comments.
 */
export interface GitalkRuntimeEnv {
  [key: string]: unknown;
}

export interface GitalkConfig {
  clientID: string;
  clientSecret: string;
  repo: string;
  owner: string;
  admin: string[];
  id: string;
  title: string;
  body: string;
  language: string;
  labels: string[];
  proxy: string;
  distractionFreeMode: boolean;
}

export interface GitalkPostInput {
  path: string;
  title: string;
  body: string;
  language?: string;
}

export interface GitalkEffectiveSettings {
  enabled: boolean;
  clientID: string;
  clientSecret: string;
  repo: string;
  owner: string;
  admin: string[];
  labels: string[];
  language: string;
  proxy: string;
  distractionFreeMode: boolean;
}

export const GITALK_DEFAULT_PROXY = '/api/comments/gitalk/token';

export function asGitalkRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(env: GitalkRuntimeEnv, key: string): string | undefined {
  const value = env[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readStoredString(stored: Record<string, unknown>, key: string): string | undefined {
  const value = stored[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readStoredList(stored: Record<string, unknown>, key: string): string[] {
  const value = stored[key];
  if (Array.isArray(value)) {
    return value
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function readList(env: GitalkRuntimeEnv, key: string): string[] {
  const value = readString(env, key);
  if (!value) return [];
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function readStoredBoolean(stored: Record<string, unknown>, key: string): boolean | undefined {
  return typeof stored[key] === 'boolean' ? (stored[key] as boolean) : undefined;
}

function readBoolean(env: GitalkRuntimeEnv, key: string): boolean {
  const value = readString(env, key)?.toLowerCase();
  return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}

/**
 * Gitalk stores one GitHub issue per page. Its documented id limit is 50
 * characters, so short readable paths are kept verbatim and longer paths use a
 * deterministic 32-bit FNV-1a suffix. Search params are intentionally excluded:
 * a post keeps the same discussion across tracking/OAuth query parameters.
 */
export function gitalkIssueId(path: string): string {
  const normalized =
    path
      .trim()
      .split(/[?#]/, 1)[0]
      ?.replace(/^\/+|\/+$/g, '') || 'home';
  const readable = `lumia-${normalized
    .replace(/[^a-z0-9/_-]+/gi, '-')
    .replace(/\//g, '-')
    .replace(/-+/g, '-')
    .toLowerCase()}`;
  if (readable.length <= 50) return readable;

  let hash = 0x811c9dc5;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `lumia-${(hash >>> 0).toString(36)}`;
}

export function mergeGitalkSettings(
  env: GitalkRuntimeEnv,
  storedValue?: unknown,
): GitalkEffectiveSettings {
  const stored = asGitalkRecord(storedValue);
  const pick = (storedKey: string, envKey: string): string =>
    readStoredString(stored, storedKey) ?? readString(env, envKey) ?? '';
  const pickList = (storedKey: string, envKey: string): string[] => {
    const storedList = readStoredList(stored, storedKey);
    return storedList.length > 0 ? storedList : readList(env, envKey);
  };

  const owner = pick('owner', 'GITALK_OWNER');
  const admins = pickList('admin', 'GITALK_ADMIN');
  const labels = pickList('labels', 'GITALK_LABELS');

  return {
    // `enabled` is optional for environment-only deployments; only an explicit
    // false (set by the admin settings page) disables Gitalk.
    enabled: readStoredBoolean(stored, 'enabled') !== false,
    clientID: pick('clientID', 'GITALK_CLIENT_ID'),
    clientSecret: pick('clientSecret', 'GITALK_CLIENT_SECRET'),
    repo: pick('repo', 'GITALK_REPO'),
    owner,
    admin: admins.length > 0 ? admins : owner ? [owner] : [],
    labels: labels.length > 0 ? labels : ['Gitalk'],
    language: pick('language', 'GITALK_LANGUAGE'),
    proxy: pick('proxy', 'GITALK_PROXY') || GITALK_DEFAULT_PROXY,
    distractionFreeMode:
      readStoredBoolean(stored, 'distractionFreeMode') ??
      readBoolean(env, 'GITALK_DISTRACTION_FREE_MODE'),
  };
}

/**
 * The four OAuth/repository fields required before any Gitalk UI may render.
 * `enabled` is checked separately because the admin settings page reports
 * "configured" (fields complete) and "enabled" independently.
 */
export function isGitalkConfigComplete(settings: GitalkEffectiveSettings): boolean {
  return Boolean(settings.clientID && settings.clientSecret && settings.repo && settings.owner);
}

/** True only when Gitalk is both enabled and fully configured. */
export function isGitalkAvailable(env: GitalkRuntimeEnv, storedValue?: unknown): boolean {
  const merged = mergeGitalkSettings(env, storedValue);
  return merged.enabled && isGitalkConfigComplete(merged);
}

/**
 * Returns the browser-safe Gitalk config only when the minimum OAuth +
 * repository fields are present. Missing/partial or disabled config hides the
 * comment area entirely, keeping existing article pages unchanged.
 */
export function resolveGitalkConfig(
  env: GitalkRuntimeEnv,
  post: GitalkPostInput,
  storedValue?: unknown,
): GitalkConfig | null {
  const merged = mergeGitalkSettings(env, storedValue);
  if (!merged.enabled || !isGitalkConfigComplete(merged)) return null;

  const title = post.title.trim().slice(0, 240);
  const body = post.body.trim().slice(0, 8_000);

  return {
    clientID: merged.clientID,
    clientSecret: merged.clientSecret,
    repo: merged.repo,
    owner: merged.owner,
    admin: merged.admin,
    id: gitalkIssueId(post.path),
    title: title || 'Lumiaki comments',
    body,
    language: merged.language || post.language || 'zh-CN',
    labels: merged.labels.slice(0, 10),
    // The site-owned Worker route exchanges the OAuth code with GitHub using
    // server-side credentials. Deployers can still point at another proxy.
    proxy: merged.proxy,
    distractionFreeMode: merged.distractionFreeMode,
  };
}
