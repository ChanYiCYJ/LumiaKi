import {
  deriveBrand,
  navItems,
  normalizeBackgroundTint,
  normalizeFocusItems,
  site,
  socialLinks,
  type SiteFocusItem,
  type SiteLink,
  type SiteThemeMode,
} from '@/config/site';
import { DEFAULT_LOCALE, localizePath, type Locale } from '@/i18n/config';
import {
  normalizeHiddenHomeModules,
  normalizeHomeModuleLayout,
  type HomeDefaultLayoutItem,
  type HomeDefaultModuleId,
} from '@/config/home-modules';
import { LOCALIZED_SITE_DEFAULTS } from '@/i18n/site-defaults';
import { SiteSettingsRepository } from '../db/site-settings-repository';

export interface PublicSocialLink extends SiteLink {
  icon?: string;
  visible?: boolean;
}

export interface PublicNavigationItem {
  label: string;
  href: string;
}

export type PublicFocusItem = SiteFocusItem;

export interface PublicSiteConfig {
  name: string;
  shortName: string;
  brandSuffix: string;
  description: string;
  tagline: string;
  author: string;
  bio: string;
  focus: PublicFocusItem[];
  github: string;
  email: string;
  locale: string;
  timeZone: string;
  footerNote: string;
  logoUrl: string;
  faviconUrl: string;
  authorAvatar: string;
  homeHeroImage: string;
  homeBackgroundImage: string;
  shareImage: string;
  /** Fixed home blocks hidden in Studio. */
  homeHiddenModules: HomeDefaultModuleId[];
  /** Order and before/after slot of the fixed home blocks. */
  homeModuleLayout: HomeDefaultLayoutItem[];
  defaultTheme: SiteThemeMode;
  backgroundTint: string;
  /** False when multilingual output is disabled in admin Settings. */
  multilingualEnabled: boolean;
  socialLinks: PublicSocialLink[];
  navigation: PublicNavigationItem[];
}

function themeMode(value: unknown): SiteThemeMode {
  return value === 'light' || value === 'dark' || value === 'system' ? value : site.defaultTheme;
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function own(stored: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(stored, key);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Normalize existing social links while preserving optional Studio fields. */
export function normalizePublicSocialLinks(
  value: unknown,
  fallback: PublicSocialLink[],
): PublicSocialLink[] {
  if (!Array.isArray(value)) return fallback;
  return value
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object' && !Array.isArray(item),
    )
    .map((item) => {
      const label = typeof item.label === 'string' ? item.label.trim() : '';
      const rawHref = typeof item.href === 'string' ? item.href : item.url;
      const href = typeof rawHref === 'string' ? rawHref.trim() : '';
      const icon = typeof item.icon === 'string' && item.icon.trim() ? item.icon.trim() : undefined;
      return {
        label,
        href,
        ...(icon ? { icon } : {}),
        visible: item.visible !== false,
      };
    })
    .filter((item) => item.label.length > 0 && item.href.length > 0)
    .slice(0, 24);
}

export function normalizePublicFocus(value: unknown): PublicFocusItem[] {
  return normalizeFocusItems(value);
}

export function normalizePublicNavigation(value: unknown): PublicNavigationItem[] {
  if (!Array.isArray(value)) return navItems.map((item) => ({ label: item.label, href: item.href }));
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

function localizedOverride(
  stored: Record<string, unknown>,
  locale: Locale,
): Record<string, unknown> | undefined {
  const all = asRecord(stored.localeSettings);
  if (!all) return undefined;
  return asRecord(all[locale]);
}

function localizeNavigation(
  items: PublicNavigationItem[],
  locale: Locale,
): PublicNavigationItem[] {
  return items.map((item) => ({ label: item.label, href: localizePath(item.href, locale) }));
}

function localizeSocialLinks(links: PublicSocialLink[], locale: Locale): PublicSocialLink[] {
  return links.map((link) => ({ ...link, href: localizePath(link.href, locale) }));
}

/**
 * Build the public site identity from the same `site_settings` table used by
 * the admin Settings panel. Missing keys fall back to the env-derived defaults
 * in `src/config/site.ts` (default locale) or the built-in locale defaults in
 * `src/i18n/site-defaults.ts`. Per-locale overrides live in the `localeSettings`
 * key: `{ en: {...}, ja: {...} }`.
 */
export function buildPublicSiteConfig(
  stored: Record<string, unknown>,
  locale: Locale = DEFAULT_LOCALE,
): PublicSiteConfig {
  const isDefault = locale === DEFAULT_LOCALE;
  const override = localizedOverride(stored, locale);
  const overrideFocus = override && Array.isArray(override.focus) ? normalizePublicFocus(override.focus) : [];
  const overrideNavigation =
    override && Array.isArray(override.navigation) ? normalizePublicNavigation(override.navigation) : [];
  // An explicitly stored (even empty) locale list means "use the built-in
  // locale defaults". A missing locale list inherits a customized global list
  // so pages added to the default navigation stay reachable in every language.
  const hasLocaleNavigation = Boolean(override && Array.isArray(override.navigation));
  const hasLocaleFocus = Boolean(override && Array.isArray(override.focus));
  const baseName = text(stored.siteName) ?? site.name;
  const name = text(override?.siteName) ?? baseName;
  const brand = deriveBrand(name);

  const baseLinks = own(stored, 'socialLinks')
    ? normalizePublicSocialLinks(stored.socialLinks, [])
    : normalizePublicSocialLinks(socialLinks(), socialLinks());
  const links = localizeSocialLinks(baseLinks, locale);

  const defaults = LOCALIZED_SITE_DEFAULTS[locale];
  const navigationSource = isDefault
    ? overrideNavigation.length > 0
      ? overrideNavigation
      : own(stored, 'navigation')
        ? normalizePublicNavigation(stored.navigation)
        : normalizePublicNavigation(navItems)
    : overrideNavigation.length > 0
      ? overrideNavigation
      : hasLocaleNavigation
        ? defaults.navigation.map((item) => ({ label: item.label, href: item.href }))
        : own(stored, 'navigation')
          ? normalizePublicNavigation(stored.navigation)
          : defaults.navigation.map((item) => ({ label: item.label, href: item.href }));
  const navigation = localizeNavigation(navigationSource, locale);

  const focus = isDefault
    ? overrideFocus.length > 0
      ? overrideFocus
      : own(stored, 'focus')
        ? normalizePublicFocus(stored.focus)
        : site.focus
    : overrideFocus.length > 0
      ? overrideFocus
      : hasLocaleFocus
        ? defaults.focus.map((label) => ({ label }))
        : own(stored, 'focus')
          ? normalizePublicFocus(stored.focus)
          : defaults.focus.map((label) => ({ label }));

  const githubLink = links.find(
    (link) => link.label.toLowerCase() === 'github' || link.icon === 'github',
  );
  const mailLink = links.find((link) => link.href.toLowerCase().startsWith('mailto:'));

  const storedFooter = typeof stored.footerNote === 'string' ? stored.footerNote.trim() : undefined;

  return {
    name,
    ...brand,
    description:
      text(override?.description) ??
      (isDefault ? text(stored.description) ?? site.description : defaults.description),
    tagline:
      text(override?.tagline) ?? (isDefault ? text(stored.tagline) ?? site.tagline : defaults.tagline),
    author: text(stored.authorName) ?? site.author,
    bio: text(override?.homeBio) ?? (isDefault ? text(stored.homeBio) ?? site.bio : defaults.bio),
    focus,
    github: githubLink?.href ?? site.github,
    email: mailLink?.href.replace(/^mailto:/i, '') ?? site.email,
    locale,
    timeZone: site.timeZone,
    footerNote:
      text(override?.footerNote) ??
      (isDefault
        ? storedFooter !== undefined
          ? storedFooter
          : site.footerNote
        : defaults.footerNote),
    logoUrl: text(stored.logoUrl) ?? site.logoUrl,
    // Logo and favicon are one control in Settings: the favicon follows the logo,
    // falling back to a previously stored favicon and then the built-in icon.
    faviconUrl: text(stored.logoUrl) ?? text(stored.faviconUrl) ?? site.faviconUrl,
    // An empty author avatar reuses the site logo (which itself falls back to the
    // built-in Lumiaki mark) instead of showing a placeholder.
    authorAvatar: text(stored.authorAvatar) ?? text(stored.logoUrl) ?? site.logoUrl,
    homeHeroImage: text(stored.homeHeroImage) ?? '',
    homeBackgroundImage: text(stored.homeBackgroundImage) ?? '',
    shareImage: text(stored.shareImage) ?? '',
    homeHiddenModules: normalizeHiddenHomeModules(stored.homeHiddenModules),
    homeModuleLayout: normalizeHomeModuleLayout(stored.homeModuleLayout),
    defaultTheme: themeMode(stored.defaultTheme),
    backgroundTint: normalizeBackgroundTint(stored.backgroundTint),
    multilingualEnabled: stored.multilingualEnabled !== false,
    socialLinks: links,
    navigation,
  };
}

export function fallbackPublicSiteConfig(locale: Locale = DEFAULT_LOCALE): PublicSiteConfig {
  return buildPublicSiteConfig({}, locale);
}

export async function getPublicSiteConfigFromRepository(
  repository: SiteSettingsRepository,
  locale: Locale = DEFAULT_LOCALE,
): Promise<PublicSiteConfig> {
  return buildPublicSiteConfig(await repository.getAll(), locale);
}

// Public layout/middleware reads site identity on every GET. D1 is fast, but a
// short in-isolate cache removes a query per page view. Writes call
// invalidatePublicSiteConfigCache() so admin changes apply immediately in the
// serving isolate; other isolates pick them up within the TTL.
const PUBLIC_SITE_CONFIG_TTL_MS = 30_000;

interface CachedSiteConfig {
  generation: number;
  expiresAt: number;
  config: PublicSiteConfig;
}

let cacheGeneration = 0;
const siteConfigCache = new WeakMap<object, Map<Locale, CachedSiteConfig>>();

export function invalidatePublicSiteConfigCache(): void {
  cacheGeneration += 1;
}

export async function getPublicSiteConfig(
  env: { DB: D1Database },
  locale: Locale = DEFAULT_LOCALE,
): Promise<PublicSiteConfig> {
  const now = Date.now();
  const perLocale = siteConfigCache.get(env.DB);
  const cached = perLocale?.get(locale);
  if (cached && cached.generation === cacheGeneration && cached.expiresAt > now) {
    return cached.config;
  }
  const config = await getPublicSiteConfigFromRepository(new SiteSettingsRepository(env.DB), locale);
  let map = perLocale;
  if (!map) {
    map = new Map<Locale, CachedSiteConfig>();
    siteConfigCache.set(env.DB, map);
  }
  map.set(locale, {
    generation: cacheGeneration,
    expiresAt: now + PUBLIC_SITE_CONFIG_TTL_MS,
    config,
  });
  return config;
}

export function visibleSocialLinks(config: Pick<PublicSiteConfig, 'socialLinks'>): PublicSocialLink[] {
  return config.socialLinks.filter((link) => link.visible !== false);
}

/**
 * Multilingual output is on by default. A disabled site keeps every stored
 * translation, but only serves the default locale and hides language UI.
 */
export async function isMultilingualEnabled(env: { DB: D1Database }): Promise<boolean> {
  return (await getPublicSiteConfig(env, DEFAULT_LOCALE)).multilingualEnabled;
}
