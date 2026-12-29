import type { SiteSettingsRepository } from '../db/site-settings-repository';
import { invalidatePublicSiteConfigCache } from './public-site-config';
import {
  asGitalkRecord,
  GITALK_DEFAULT_PROXY,
  isGitalkConfigComplete,
  mergeGitalkSettings,
} from '@/config/gitalk';
import {
  DEFAULT_BACKGROUND_TINT,
  navItems,
  normalizeBackgroundTint,
  normalizeFocusItems,
  site,
  socialLinks,
  type SiteFocusItem,
} from '@/config/site';
import {
  normalizeHomeModuleLayout,
  normalizeHiddenHomeModules,
  type HomeDefaultLayoutItem,
  type HomeDefaultModuleId,
} from '@/config/home-modules';

export const DEFAULT_SITE_SETTINGS = {
  siteName: 'Lumiaki',
  description: site.description,
  defaultTheme: 'system',
  backgroundTint: DEFAULT_BACKGROUND_TINT,
  language: 'zh-CN',
  timezone: 'Asia/Hong_Kong',
  homeBio: site.bio,
  tagline: site.tagline,
  footerNote: site.footerNote,
} as const;

export interface AdminSocialLink {
  label: string;
  url: string;
  icon?: string;
  visible?: boolean;
}

export interface AdminNavigationItem {
  label: string;
  href: string;
}

export type AdminFocusItem = SiteFocusItem;

export interface AdminLocaleSettings {
  siteName: string;
  description: string;
  homeBio: string;
  tagline: string;
  footerNote: string;
  navigation: AdminNavigationItem[];
  focus: AdminFocusItem[];
}

export type AdminLocaleKey = 'en' | 'ja';
export type AdminLocaleSettingsMap = Record<AdminLocaleKey, AdminLocaleSettings>;

export interface AdminSiteSettings {
  siteName: string;
  description: string;
  homeBio: string;
  tagline: string;
  footerNote: string;
  logoUrl: string;
  faviconUrl: string;
  authorAvatar: string;
  homeHeroImage: string;
  homeBackgroundImage: string;
  shareImage: string;
  /** Fixed home blocks hidden in Studio: profile / featured / latest / taxonomy. */
  homeHiddenModules: HomeDefaultModuleId[];
  /** Order and before/after slot of the fixed home blocks. */
  homeModuleLayout: HomeDefaultLayoutItem[];
  authorName: string;
  /** Whether the public site serves en/ja locales and translation UI. */
  multilingualEnabled: boolean;
  language: string;
  timezone: string;
  defaultTheme: 'light' | 'dark' | 'system';
  backgroundTint: string;
  socialLinks: AdminSocialLink[];
  navigation: AdminNavigationItem[];
  focus: AdminFocusItem[];
  localeSettings: AdminLocaleSettingsMap;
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

function normalizeSocialLinks(value: unknown): AdminSocialLink[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) &&
        typeof item === 'object' &&
        !Array.isArray(item),
    )
    .map((item) => {
      const rawUrl = typeof item.url === 'string' ? item.url : item.href;
      const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
      const label = typeof item.label === 'string' ? item.label.trim() : '';
      const icon = typeof item.icon === 'string' && item.icon.trim() ? item.icon.trim() : undefined;
      return {
        label,
        url,
        ...(icon ? { icon } : {}),
        ...(typeof item.visible === 'boolean' ? { visible: item.visible } : {}),
      };
    })
    .filter((item) => item.label.length > 0 && item.url.length > 0)
    .slice(0, 24);
}

function defaultAdminSocialLinks(): AdminSocialLink[] {
  return socialLinks().map((link) => ({
    label: link.label,
    url: link.href,
    ...(link.icon ? { icon: link.icon } : {}),
    visible: link.visible !== false,
  }));
}

function normalizeNavigation(value: unknown): AdminNavigationItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object' && !Array.isArray(item),
    )
    .map((item) => ({
      label: typeof item.label === 'string' ? item.label.trim() : '',
      href: typeof item.href === 'string' ? item.href.trim() : '',
    }))
    .filter((item) => item.label.length > 0 && item.href.length > 0)
    .slice(0, 20);
}

function defaultNavigation(): AdminNavigationItem[] {
  return navItems.map((item) => ({ label: item.label, href: item.href }));
}

function asPlainRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function emptyAdminLocaleSettings(): AdminLocaleSettings {
  return {
    siteName: '',
    description: '',
    homeBio: '',
    tagline: '',
    footerNote: '',
    navigation: [],
    focus: [],
  };
}

function normalizeAdminLocaleSettings(value: unknown): AdminLocaleSettings {
  const record = asPlainRecord(value) ?? {};
  return {
    siteName: asText(record.siteName, '').trim(),
    description: asText(record.description, '').trim(),
    homeBio: asText(record.homeBio, '').trim(),
    tagline: asText(record.tagline, '').trim(),
    footerNote: asText(record.footerNote, '').trim(),
    navigation: normalizeNavigation(record.navigation),
    focus: normalizeFocusItems(record.focus),
  };
}

function normalizeLocaleSettingsMap(value: unknown): AdminLocaleSettingsMap {
  const record = asPlainRecord(value) ?? {};
  return {
    en: normalizeAdminLocaleSettings(record.en),
    ja: normalizeAdminLocaleSettings(record.ja),
  };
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
    const gitalkComplete = isGitalkConfigComplete(mergedGitalk);

    return {
      settings: {
        siteName: storedName ?? envName ?? DEFAULT_SITE_SETTINGS.siteName,
        description: asText(stored.description, DEFAULT_SITE_SETTINGS.description),
        homeBio: asText(stored.homeBio, DEFAULT_SITE_SETTINGS.homeBio),
        tagline: asText(stored.tagline, DEFAULT_SITE_SETTINGS.tagline),
        footerNote: asText(stored.footerNote, DEFAULT_SITE_SETTINGS.footerNote),
        logoUrl: asText(stored.logoUrl, ''),
        faviconUrl: asText(stored.faviconUrl, site.faviconUrl),
        authorAvatar: asText(stored.authorAvatar, ''),
        homeHeroImage: asText(stored.homeHeroImage, ''),
        homeBackgroundImage: asText(stored.homeBackgroundImage, ''),
        shareImage: asText(stored.shareImage, ''),
        homeHiddenModules: normalizeHiddenHomeModules(stored.homeHiddenModules),
        homeModuleLayout: normalizeHomeModuleLayout(stored.homeModuleLayout),
        authorName: asText(stored.authorName, ''),
        multilingualEnabled: stored.multilingualEnabled !== false,
        language: asText(stored.language, DEFAULT_SITE_SETTINGS.language),
        timezone: asText(stored.timezone, DEFAULT_SITE_SETTINGS.timezone),
        defaultTheme,
        backgroundTint: normalizeBackgroundTint(stored.backgroundTint),
        socialLinks:
          Object.prototype.hasOwnProperty.call(stored, 'socialLinks')
            ? normalizeSocialLinks(stored.socialLinks)
            : defaultAdminSocialLinks(),
        navigation:
          Object.prototype.hasOwnProperty.call(stored, 'navigation')
            ? normalizeNavigation(stored.navigation)
            : defaultNavigation(),
        focus:
          Object.prototype.hasOwnProperty.call(stored, 'focus')
            ? normalizeFocusItems(stored.focus)
            : site.focus,
        localeSettings: normalizeLocaleSettingsMap(stored.localeSettings),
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
    if (Array.isArray(nextPatch.focus)) {
      nextPatch.focus = normalizeFocusItems(nextPatch.focus);
    }
    if (Array.isArray(nextPatch.homeModuleLayout)) {
      nextPatch.homeModuleLayout = normalizeHomeModuleLayout(nextPatch.homeModuleLayout);
    }
    if (Array.isArray(nextPatch.homeHiddenModules)) {
      nextPatch.homeHiddenModules = normalizeHiddenHomeModules(nextPatch.homeHiddenModules);
    }
    const incomingLocaleSettings = asPlainRecord(patch.localeSettings);
    if (incomingLocaleSettings) {
      const existingLocaleSettings = asPlainRecord(await this.settings.get('localeSettings')) ?? {};
      const mergedLocaleSettings: Record<string, unknown> = { ...existingLocaleSettings };
      for (const locale of ['en', 'ja'] as const) {
        const incomingEntry = asPlainRecord(incomingLocaleSettings[locale]);
        if (!incomingEntry) continue;
        const existingEntry = asPlainRecord(existingLocaleSettings[locale]) ?? {};
        const mergedEntry: Record<string, unknown> = { ...existingEntry, ...incomingEntry };
        if (Array.isArray(mergedEntry.focus)) {
          mergedEntry.focus = normalizeFocusItems(mergedEntry.focus);
        }
        if (Array.isArray(mergedEntry.navigation)) {
          mergedEntry.navigation = normalizeNavigation(mergedEntry.navigation);
        }
        mergedLocaleSettings[locale] = mergedEntry;
      }
      nextPatch.localeSettings = mergedLocaleSettings;
    }
    if (typeof nextPatch.backgroundTint === 'string') {
      nextPatch.backgroundTint = normalizeBackgroundTint(nextPatch.backgroundTint);
    }
    await this.settings.setMany(nextPatch, actorId);
    invalidatePublicSiteConfigCache();
    return (await this.get()).settings;
  }
}
