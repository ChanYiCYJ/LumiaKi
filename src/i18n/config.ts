/**
 * Locale configuration for the public site.
 *
 * URL scheme: default locale (zh-CN) is unprefixed; other locales use a
 * path prefix (`/en`, `/ja`). Admin, API, preview and auth routes are never
 * prefixed — admin UI stays in Chinese and public APIs take `?locale=`.
 */
export const DEFAULT_LOCALE = 'zh-CN';
export const LOCALES = ['zh-CN', 'en', 'ja'] as const;
export type Locale = (typeof LOCALES)[number];

export interface LocaleMeta {
  /** Native display name used by the language switcher. */
  label: string;
  /** Compact label for tight controls (mobile menu button). */
  shortLabel: string;
  htmlLang: string;
  ogLocale: string;
  /** URL path prefix without slashes; empty for the default locale. */
  prefix: string;
  /** BCP 47 locale for Intl.DateTimeFormat. */
  intlLocale: string;
}

export const LOCALE_META: Record<Locale, LocaleMeta> = {
  'zh-CN': {
    label: '简体中文',
    shortLabel: '中文',
    htmlLang: 'zh-CN',
    ogLocale: 'zh_CN',
    prefix: '',
    intlLocale: 'zh-CN',
  },
  en: {
    label: 'English',
    shortLabel: 'EN',
    htmlLang: 'en',
    ogLocale: 'en_US',
    prefix: 'en',
    intlLocale: 'en-US',
  },
  ja: {
    label: '日本語',
    shortLabel: '日本語',
    htmlLang: 'ja',
    ogLocale: 'ja_JP',
    prefix: 'ja',
    intlLocale: 'ja-JP',
  },
};

const LOCALE_SET = new Set<string>(LOCALES);

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && LOCALE_SET.has(value);
}

/** Accepts canonical tags and common aliases (`en-US`, `ja-JP`, `zh`, `zh-cn`). */
export function parseLocale(value: unknown): Locale | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === 'zh' || normalized === 'zh-cn' || normalized === 'zh_cn' || normalized.startsWith('zh-')) {
    return 'zh-CN';
  }
  if (normalized === 'en' || normalized.startsWith('en-') || normalized.startsWith('en_')) return 'en';
  if (normalized === 'ja' || normalized.startsWith('ja-') || normalized.startsWith('ja_')) return 'ja';
  return null;
}

export interface LocalePathMatch {
  locale: Locale;
  hasPrefix: boolean;
  /** Pathname with the locale prefix removed (still starts with `/`). */
  canonicalPath: string;
}

/**
 * Match `/en`, `/en/...`, `/ja`, `/ja/...`. Paths like `/english` or
 * `/japan` are not matched.
 */
export function matchLocalePath(pathname: string): LocalePathMatch {
  const path = pathname.startsWith('/') ? pathname : `/${pathname}`;
  for (const locale of LOCALES) {
    const prefix = LOCALE_META[locale].prefix;
    if (!prefix) continue;
    if (path === `/${prefix}`) {
      return { locale, hasPrefix: true, canonicalPath: '/' };
    }
    if (path.startsWith(`/${prefix}/`)) {
      const rest = path.slice(prefix.length + 1);
      return { locale, hasPrefix: true, canonicalPath: rest || '/' };
    }
  }
  return { locale: DEFAULT_LOCALE, hasPrefix: false, canonicalPath: path };
}

/**
 * Prefix a canonical (unprefixed) internal path for a target locale.
 * External URLs, hashes, mailto links and already-localized paths are
 * handled conservatively: only same-origin root-relative paths are prefixed.
 */
export function localizePath(path: string, locale: Locale): string {
  if (!path.startsWith('/') || path.startsWith('//')) return path;
  const prefix = LOCALE_META[locale].prefix;
  if (!prefix) {
    // Default locale: strip another locale's prefix if present.
    const match = matchLocalePath(path);
    return match.hasPrefix ? match.canonicalPath : path;
  }
  const match = matchLocalePath(path);
  const canonical = match.hasPrefix ? match.canonicalPath : path;
  if (canonical === '/') return `/${prefix}`;
  return `/${prefix}${canonical}`;
}

/** Path to the same canonical page in another locale (keeps query/hash). */
export function switchLocalePath(pathWithQuery: string, target: Locale): string {
  const url = new URL(pathWithQuery, 'https://lumia.local');
  const { canonicalPath } = matchLocalePath(url.pathname);
  const localized = localizePath(canonicalPath, target);
  return `${localized}${url.search}${url.hash}`;
}

/**
 * Routes that are intentionally not locale-prefixed (admin, API, auth,
 * preview, skill docs). Locale-prefixed requests that canonicalize into
 * these areas are served as-is (no rewrite), e.g. `/en/admin` is not a route.
 */
export function isLocaleExcludedPath(canonicalPath: string): boolean {
  const p = canonicalPath;
  return (
    p === '/api' ||
    p.startsWith('/api/') ||
    p === '/admin' ||
    p.startsWith('/admin/') ||
    p === '/login' ||
    p.startsWith('/preview/') ||
    p === '/skills' ||
    p.startsWith('/skills/') ||
    p.startsWith('/_astro/') ||
    p === '/studio-bridge.js' ||
    p.startsWith('/_image') ||
    p === '/favicon.svg'
  );
}

/** All locale variants of a canonical path (used for hreflang defaults). */
export function localizedVariants(canonicalPath: string): Record<Locale, string> {
  const result = {} as Record<Locale, string>;
  for (const locale of LOCALES) {
    result[locale] = localizePath(canonicalPath, locale);
  }
  return result;
}

/**
 * Locales that should appear in the language switcher.
 *
 * When `links` is omitted, every locale is offered for ordinary routes.
 * Detail pages pass an explicit map whose missing translations point at the
 * source-language fallback, so switching language never hides content.
 */
export function localeSwitchLocales(
  links?: Partial<Record<Locale, string>>,
): Locale[] {
  if (!links) return [...LOCALES];
  return LOCALES.filter((locale) => {
    const href = links[locale];
    return typeof href === 'string' && href.trim().length > 0;
  });
}
