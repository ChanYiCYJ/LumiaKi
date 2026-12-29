import {
  articleLayout,
  createThemeStyle,
  fonts,
  lightArticleColors,
} from '@haklex/rich-style-token';

/**
 * The admin workspace reuses the exact tokens that render the public site.
 * Lumia Chat only informs layout and interaction; every colour, font, radius,
 * border and shadow below comes from Lumia's Haklex article theme.
 */
const haklexLight = createThemeStyle({
  color: lightArticleColors,
  typography: fonts,
  borderRadius: articleLayout.borderRadius,
  layout: articleLayout.layout,
  boxShadow: articleLayout.boxShadow,
  spacing: articleLayout.spacing,
  flow: articleLayout.flow,
}) as unknown as Record<string, string>;

export const ADMIN_SIDEBAR_STORAGE_KEY = 'lumia-admin-sidebar';
export const ADMIN_SIDEBAR_WIDTH = '248px';
export const ADMIN_SIDEBAR_RAIL = '64px';
export const ADMIN_TOP_BAR_HEIGHT = '52px';
export const ADMIN_MAX_WIDTH = '1120px';

export function adminThemeCss(): string {
  const variables: Record<string, string> = {
    ...haklexLight,
    // `createThemeStyle` only maps keys that exist in the public contract;
    // these two font primitives are part of the same Haklex token object.
    '--rc-font-latin': fonts.fontLatin,
    '--rc-font-cjk': fonts.fontCjk,

    // Admin semantic aliases. They intentionally point at public tokens.
    '--admin-bg': lightArticleColors.bgSecondary,
    '--admin-surface': lightArticleColors.bg,
    '--admin-surface-subtle': lightArticleColors.bgSecondary,
    '--admin-surface-muted': lightArticleColors.bgTertiary,
    '--admin-ink': lightArticleColors.text,
    '--admin-ink-secondary': lightArticleColors.textSecondary,
    '--admin-muted': lightArticleColors.textTertiary,
    '--admin-faint': lightArticleColors.textQuaternary,
    '--admin-border': lightArticleColors.border,
    '--admin-border-subtle': lightArticleColors.borderSubtle,
    '--admin-fill': lightArticleColors.fill,
    '--admin-fill-secondary': lightArticleColors.fillSecondary,
    '--admin-fill-tertiary': lightArticleColors.fillTertiary,
    '--admin-accent': lightArticleColors.accent,
    '--admin-accent-soft': '#eff6ff',
    '--admin-success': '#15803d',
    '--admin-success-soft': '#f0fdf4',
    '--admin-success-border': '#bbf7d0',
    '--admin-warning': '#b45309',
    '--admin-warning-soft': '#fffbeb',
    '--admin-warning-border': '#fde68a',
    '--admin-danger': '#b91c1c',
    '--admin-danger-soft': '#fef2f2',
    '--admin-danger-border': '#fecaca',
    '--admin-font-sans': fonts.fontFamilySans,
    '--admin-font-mono': fonts.fontMono,
    '--admin-radius-sm': articleLayout.borderRadius.sm,
    '--admin-radius-md': articleLayout.borderRadius.md,
    '--admin-radius-lg': articleLayout.borderRadius.lg,
    '--admin-shadow-menu': articleLayout.boxShadow.menu,
    '--admin-shadow-modal': articleLayout.boxShadow.modal,
    '--admin-max-width': ADMIN_MAX_WIDTH,
    '--admin-sidebar-width': ADMIN_SIDEBAR_WIDTH,
    '--admin-sidebar-rail': ADMIN_SIDEBAR_RAIL,
    '--admin-topbar-height': ADMIN_TOP_BAR_HEIGHT,
    '--admin-duration-fast': '140ms',
    '--admin-duration-base': '220ms',
    '--admin-ease': 'cubic-bezier(0.2, 0, 0, 1)',
  };

  return `:root{${Object.entries(variables)
    .map(([key, value]) => `${key}:${value};`)
    .join('')}}`;
}
