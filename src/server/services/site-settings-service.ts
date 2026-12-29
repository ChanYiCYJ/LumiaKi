import type { SiteSettingsRepository } from '../db/site-settings-repository';
import {
  asGitalkRecord,
  GITALK_DEFAULT_PROXY,
  mergeGitalkSettings,
} from '@/config/gitalk';

export const DEFAULT_SITE_SETTINGS = {
  siteName: 'Lumia Blog',
  description: 'An AI-native personal blog about ideas, code and writing.',
  defaultTheme: 'system',
  language: 'zh-CN',
  timezone: 'Asia/Hong_Kong',
} as const;

export interface AdminSiteSettings {
  siteName: string;
  description: string;
  authorName: string;
  language: string;
  timezone: string;
  defaultTheme: 'light' | 'dark' | 'system';
  socialLinks: Array<{ label: string; url: string }>;
  siteUrl: string;
  gitalk: AdminGitalkSettings;
}

export interface AdminGitalkSettings {
  /** Effective config is enabled and has all required GitHub OAuth/repository fields. */
  configured: boolean;
  enabled: boolean;
  clientID: string;
  /** Always blank in admin reads; submit a new value to replace. */
  clientSecret: string;
  hasClientSecret: boolean;
  repo: string;
  owner: string;
  admin: string;
  labels: string;
  language: string;
  proxy: string;
  distractionFreeMode: boolean;
}

function asText(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function normalizeSocialLinks(value: unknown): Array<{ label: string; url: string }> {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is { label: string; url: string } =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as { label?: unknown }).label === 'string' &&
        typeof (item as { url?: unknown }).url === 'string',
    )
    .map((item) => ({ label: item.label.trim(), url: item.url.trim() }))
    .filter((item) => item.label.length > 0 && item.url.length > 0)
    .slice(0, 12);
}

/**
 * Typed view over the existing site_settings key/value table. Only the keys in
 * siteSettingsUpdateSchema can be written by the admin UI; unrelated keys
 * (for example future AI configuration) are preserved untouched.
 */
export class AdminSiteSettingsService {
  constructor(
    private readonly settings: SiteSettingsRepository,
    private readonly env: Pick<
      Cloudflare.Env,
      | 'SITE_NAME'
      | 'SITE_URL'
      | 'GITALK_CLIENT_ID'
      | 'GITALK_CLIENT_SECRET'
      | 'GITALK_REPO'
      | 'GITALK_OWNER'
      | 'GITALK_ADMIN'
      | 'GITALK_LABELS'
      | 'GITALK_LANGUAGE'
      | 'GITALK_PROXY'
      | 'GITALK_DISTRACTION_FREE_MODE'
    >,
  ) {}

  async get(): Promise<{
    settings: AdminSiteSettings;
    siteNameSource: 'database' | 'environment' | 'default';
  }> {
    const stored = await this.settings.getAll();
    const storedName = typeof stored.siteName === 'string' && stored.siteName.trim() ? stored.siteName : null;
    const envName = this.env.SITE_NAME?.trim() || null;
    const siteNameSource: 'database' | 'environment' | 'default' = storedName
      ? 'database'
      : envName
        ? 'environment'
        : 'default';
    const rawTheme = stored.defaultTheme;
    const defaultTheme =
      rawTheme === 'light' || rawTheme === 'dark' || rawTheme === 'system'
        ? rawTheme
        : DEFAULT_SITE_SETTINGS.defaultTheme;
    const mergedGitalk = mergeGitalkSettings(this.env, stored.gitalk);
    const gitalkComplete = Boolean(
      mergedGitalk.clientID &&
        mergedGitalk.clientSecret &&
        mergedGitalk.repo &&
        mergedGitalk.owner,
    );

    return {
      settings: {
        siteName: storedName ?? envName ?? DEFAULT_SITE_SETTINGS.siteName,
        description: asText(stored.description, DEFAULT_SITE_SETTINGS.description),
        authorName: asText(stored.authorName, ''),
        language: asText(stored.language, DEFAULT_SITE_SETTINGS.language),
        timezone: asText(stored.timezone, DEFAULT_SITE_SETTINGS.timezone),
        defaultTheme,
        socialLinks: normalizeSocialLinks(stored.socialLinks),
        siteUrl: this.env.SITE_URL ?? '',
        gitalk: {
          configured: gitalkComplete,
          // An incomplete configuration cannot be "enabled" even when env
          // values supply only part of the fields.
          enabled: gitalkComplete && mergedGitalk.enabled,
          clientID: mergedGitalk.clientID,
          clientSecret: '',
          hasClientSecret: Boolean(mergedGitalk.clientSecret),
          repo: mergedGitalk.repo,
          owner: mergedGitalk.owner,
          admin: mergedGitalk.admin.join(', '),
          labels: mergedGitalk.labels.join(', '),
          language: mergedGitalk.language || asText(stored.language, DEFAULT_SITE_SETTINGS.language),
          proxy: mergedGitalk.proxy || GITALK_DEFAULT_PROXY,
          distractionFreeMode: mergedGitalk.distractionFreeMode,
        },
      },
      siteNameSource,
    };
  }

  async save(patch: Record<string, unknown>, actorId: string): Promise<AdminSiteSettings> {
    const nextPatch: Record<string, unknown> = { ...patch };
    const incomingGitalk = patch.gitalk;
    if (incomingGitalk && typeof incomingGitalk === 'object' && !Array.isArray(incomingGitalk)) {
      const existing = asGitalkRecord(await this.settings.get('gitalk'));
      const incoming = { ...(incomingGitalk as Record<string, unknown>) };
      const incomingSecret =
        typeof incoming.clientSecret === 'string' ? incoming.clientSecret.trim() : '';
      if (!incomingSecret) delete incoming.clientSecret;
      nextPatch.gitalk = { ...existing, ...incoming };
    }
    await this.settings.setMany(nextPatch, actorId);
    return (await this.get()).settings;
  }
}
