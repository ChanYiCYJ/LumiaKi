export interface SiteLink {
  label: string;
  href: string;
  icon?: string;
  visible?: boolean;
}

export const FOCUS_ICON_OPTIONS = [
  { id: 'sparkles', label: '灵感' },
  { id: 'cpu', label: 'AI 工程' },
  { id: 'code', label: 'Web 开发' },
  { id: 'globe', label: '互联网' },
  { id: 'book-open', label: '知识系统' },
  { id: 'brain', label: '思考' },
  { id: 'layers', label: '系统设计' },
  { id: 'database', label: '数据' },
  { id: 'terminal', label: '终端' },
  { id: 'palette', label: '设计' },
  { id: 'feather', label: '写作' },
  { id: 'rocket', label: '产品' },
] as const;

export type FocusIconId = (typeof FOCUS_ICON_OPTIONS)[number]['id'];

const focusIconIds = new Set<string>(FOCUS_ICON_OPTIONS.map((option) => option.id));

export function isFocusIconId(value: string): value is FocusIconId {
  return focusIconIds.has(value);
}

export function isSiteAssetUrl(value: string): boolean {
  return (value.startsWith('/') && !value.startsWith('//')) || /^https?:\/\//i.test(value);
}

export interface SiteFocusItem {
  label: string;
  icon?: FocusIconId;
  iconUrl?: string;
}

const DEFAULT_FOCUS_LABELS = ['AI Engineering', 'Web Development', 'Knowledge Systems'];

/** Accepts legacy string items and ignores unknown icons or unsafe image URLs. */
export function normalizeFocusItems(value: unknown): SiteFocusItem[] {
  if (!Array.isArray(value)) return [];
  const result: SiteFocusItem[] = [];
  for (const raw of value) {
    if (result.length >= 12) break;
    if (typeof raw === 'string') {
      const label = raw.trim().slice(0, 40);
      if (label) result.push({ label });
      continue;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const label = typeof item.label === 'string' ? item.label.trim().slice(0, 40) : '';
    if (!label) continue;
    const iconCandidate = typeof item.icon === 'string' ? item.icon.trim() : '';
    const icon = iconCandidate && isFocusIconId(iconCandidate) ? iconCandidate : undefined;
    const iconUrlCandidate = typeof item.iconUrl === 'string' ? item.iconUrl.trim() : '';
    const iconUrl =
      iconUrlCandidate && iconUrlCandidate.length <= 2_000 && isSiteAssetUrl(iconUrlCandidate)
        ? iconUrlCandidate
        : undefined;
    result.push({
      label,
      ...(icon ? { icon } : {}),
      ...(iconUrl ? { iconUrl } : {}),
    });
  }
  return result;
}

export type SiteThemeMode = 'light' | 'dark' | 'system';

export const DEFAULT_BACKGROUND_TINT = '#2563eb';

export const BACKGROUND_TINT_PRESETS = [
  { label: '蓝色', value: '#2563eb' },
  { label: '靛紫', value: '#6366f1' },
  { label: '青色', value: '#0ea5e9' },
  { label: '薄荷', value: '#10b981' },
  { label: '琥珀', value: '#f59e0b' },
  { label: '玫红', value: '#ec4899' },
] as const;

const BACKGROUND_TINT_PATTERN = /^#[0-9a-f]{6}$/i;

export function normalizeBackgroundTint(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_BACKGROUND_TINT;
  const trimmed = value.trim();
  return BACKGROUND_TINT_PATTERN.test(trimmed) ? trimmed.toLowerCase() : DEFAULT_BACKGROUND_TINT;
}

export interface SiteConfig {
  name: string;
  shortName: string;
  brandSuffix: string;
  description: string;
  tagline: string;
  author: string;
  bio: string;
  focus: SiteFocusItem[];
  github: string;
  email: string;
  locale: string;
  timeZone: string;
  footerNote: string;
  logoUrl: string;
  faviconUrl: string;
  defaultTheme: SiteThemeMode;
  backgroundTint: string;
}

const env = import.meta.env as Record<string, string | undefined>;

/**
 * Site identity lives in configuration, not in the content database.
 * Articles, categories and tags always come from D1.
 */
const siteName = env.PUBLIC_SITE_NAME || 'Lumiaki';

/** Keep the existing "Name + Blog" suffix split while making siteName dynamic. */
export function deriveBrand(name: string): { shortName: string; brandSuffix: string } {
  const trimmed = name.trim() || 'Lumiaki';
  const withSuffix = /^(.*?)\s+Blog$/i.exec(trimmed);
  return withSuffix?.[1]
    ? { shortName: withSuffix[1], brandSuffix: 'Blog' }
    : { shortName: trimmed, brandSuffix: '' };
}

export const site: SiteConfig = {
  name: siteName,
  ...deriveBrand(siteName),
  description:
    env.PUBLIC_SITE_DESCRIPTION ||
    'Lumia 的个人博客与知识空间，记录 AI 工程、Web 开发与长期主义的思考。',
  tagline: 'Personal Blog & Knowledge Space',
  author: env.PUBLIC_SITE_AUTHOR || 'Lumia',
  bio: '写代码，也写关于代码的思考。这里存放一些可以被反复阅读的长文，关于智能系统、网页与知识的组织方式。',
  focus: DEFAULT_FOCUS_LABELS.map((label) => ({ label })),
  github: env.PUBLIC_SITE_GITHUB || 'https://github.com/ChanYiCYJ',
  email: env.PUBLIC_SITE_EMAIL || '',
  locale: 'zh-CN',
  timeZone: 'Asia/Shanghai',
  footerNote: '写作、代码与长期主义。',
  logoUrl: '',
  faviconUrl: '/favicon.svg',
  defaultTheme: 'system',
  backgroundTint: DEFAULT_BACKGROUND_TINT,
};

export const navItems: SiteLink[] = [
  { label: 'Home', href: '/' },
  { label: 'Articles', href: '/articles' },
  { label: 'Categories', href: '/categories' },
  { label: 'Tags', href: '/tags' },
  { label: 'About', href: '/about' },
];

export function socialLinks(): SiteLink[] {
  const links: SiteLink[] = [{ label: 'GitHub', href: site.github, icon: 'github', visible: true }];
  if (site.email) {
    links.push({ label: 'Email', href: `mailto:${site.email}`, icon: 'mail', visible: true });
  }
  links.push({ label: 'RSS', href: '/rss.xml', icon: 'rss', visible: true });
  return links;
}
