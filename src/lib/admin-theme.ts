import {
  articleLayout,
  createThemeStyle,
  darkColors,
  fonts,
  lightArticleColors,
} from '@haklex/rich-style-token';

import { initialThemeStateFromCookie, type ThemeMode } from './theme-preference';

/**
 * The admin workspace reuses the exact tokens that render the public site.
 * Lumia Chat only informs layout and interaction; every colour, font, radius,
 * border and shadow below comes from Lumiaki's Haklex article theme.
 */
export const ADMIN_SIDEBAR_STORAGE_KEY = 'lumia-admin-sidebar';
export const ADMIN_SIDEBAR_WIDTH = '248px';
export const ADMIN_SIDEBAR_RAIL = '64px';
export const ADMIN_TOP_BAR_HEIGHT = '52px';
export const ADMIN_MAX_WIDTH = '1120px';

const haklexLight = createThemeStyle({
  color: lightArticleColors,
  typography: fonts,
  borderRadius: articleLayout.borderRadius,
  layout: articleLayout.layout,
  boxShadow: articleLayout.boxShadow,
  spacing: articleLayout.spacing,
  flow: articleLayout.flow,
}) as unknown as Record<string, string>;

// Dark pages use the Haklex dark palette with the page/surface pair swapped so
// raised cards stay lighter than the canvas, mirroring the light hierarchy.
const adminDarkColors = {
  ...darkColors,
  bg: darkColors.bgSecondary,
  bgSecondary: darkColors.bg,
};

const darkShadows = {
  xs: '0 0 0 1px var(--rc-ring), 0 1px 2px rgb(0 0 0 / 0.36)',
  topBar:
    '0 0 0 1px var(--rc-ring), 0 8px 24px rgb(0 0 0 / 0.42), 0 16px 40px -12px rgb(0 0 0 / 0.5)',
  modal: '0 0 0 1px rgb(255 255 255 / 0.1), 0 24px 64px -16px rgb(0 0 0 / 0.7)',
  menu:
    '0 0 0 1px var(--rc-ring), 0 8px 24px rgb(0 0 0 / 0.45), 0 16px 40px -12px rgb(0 0 0 / 0.55)',
};

const haklexDark = createThemeStyle({
  color: adminDarkColors,
  typography: fonts,
  borderRadius: articleLayout.borderRadius,
  layout: articleLayout.layout,
  boxShadow: darkShadows,
  spacing: articleLayout.spacing,
  flow: articleLayout.flow,
}) as unknown as Record<string, string>;

function colorHostVars(colors: Record<string, string>): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [key, value] of Object.entries(colors)) {
    const kebab = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    variables[`--rc-host-${kebab}`] = value;
  }
  return variables;
}

const sharedFontVars: Record<string, string> = {
  // `createThemeStyle` only maps keys that exist in the public contract;
  // these two font primitives are part of the same Haklex token object.
  '--rc-font-latin': fonts.fontLatin,
  '--rc-font-cjk': fonts.fontCjk,
  '--rc-host-font-latin': fonts.fontLatin,
  '--rc-host-font-cjk': fonts.fontCjk,
  '--rc-host-font-family': fonts.fontFamilySans,
  '--rc-host-font-family-sans': fonts.fontFamilySans,
  '--rc-host-font-family-serif': fonts.fontFamilySerif,
  '--rc-host-font-family-kai': fonts.fontFamilyKai,
  '--rc-host-font-mono': fonts.fontMono,
};

const sharedAdminVars: Record<string, string> = {
  '--admin-font-sans': fonts.fontFamilySans,
  '--admin-font-mono': fonts.fontMono,
  // Studio's control scale: 4px for buttons, inputs and rows; 8px only for
  // overlays (modal, menus). Keeping the aliases in sync lets the admin
  // primitives share the exact geometry of src/styles/studio.css.
  '--admin-radius-sm': articleLayout.borderRadius.sm,
  '--admin-radius-md': articleLayout.borderRadius.sm,
  '--admin-radius-lg': '8px',
  '--admin-max-width': ADMIN_MAX_WIDTH,
  '--admin-sidebar-width': ADMIN_SIDEBAR_WIDTH,
  '--admin-sidebar-rail': ADMIN_SIDEBAR_RAIL,
  '--admin-topbar-height': ADMIN_TOP_BAR_HEIGHT,
  '--admin-duration-fast': '140ms',
  '--admin-duration-base': '220ms',
  '--admin-ease': 'cubic-bezier(0.2, 0, 0, 1)',
};

const lightAdminVars: Record<string, string> = {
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
  '--admin-shadow-menu': articleLayout.boxShadow.menu,
  '--admin-shadow-modal': articleLayout.boxShadow.modal,
};

const darkAdminVars: Record<string, string> = {
  '--admin-bg': adminDarkColors.bgSecondary,
  '--admin-surface': adminDarkColors.bg,
  '--admin-surface-subtle': adminDarkColors.bgSecondary,
  '--admin-surface-muted': adminDarkColors.bgTertiary,
  '--admin-ink': adminDarkColors.text,
  '--admin-ink-secondary': adminDarkColors.textSecondary,
  '--admin-muted': adminDarkColors.textTertiary,
  '--admin-faint': adminDarkColors.textQuaternary,
  '--admin-border': adminDarkColors.border,
  '--admin-border-subtle': adminDarkColors.borderSubtle,
  '--admin-fill': adminDarkColors.fill,
  '--admin-fill-secondary': adminDarkColors.fillSecondary,
  '--admin-fill-tertiary': adminDarkColors.fillTertiary,
  '--admin-accent': adminDarkColors.accent,
  '--admin-accent-soft': `color-mix(in oklab, ${adminDarkColors.accent} 16%, transparent)`,
  '--admin-success': '#4ade80',
  '--admin-success-soft': 'color-mix(in oklab, #4ade80 14%, transparent)',
  '--admin-success-border': 'color-mix(in oklab, #4ade80 36%, transparent)',
  '--admin-warning': '#fbbf24',
  '--admin-warning-soft': 'color-mix(in oklab, #fbbf24 14%, transparent)',
  '--admin-warning-border': 'color-mix(in oklab, #fbbf24 36%, transparent)',
  '--admin-danger': '#f87171',
  '--admin-danger-soft': 'color-mix(in oklab, #f87171 14%, transparent)',
  '--admin-danger-border': 'color-mix(in oklab, #f87171 36%, transparent)',
  '--admin-shadow-menu': darkShadows.menu,
  '--admin-shadow-modal': darkShadows.modal,
};

// Legacy Tailwind utilities in admin islands read these theme variables.
// Remapping them under the dark root flips every existing panel without
// touching the business components.
const darkTailwindVars: Record<string, string> = {
  '--color-white': '#121212',
  '--color-zinc-50': '#171717',
  '--color-zinc-100': '#232323',
  '--color-zinc-200': '#2f2f2f',
  '--color-zinc-300': '#555555',
  '--color-zinc-400': '#858585',
  '--color-zinc-500': '#a1a1a1',
  '--color-zinc-600': '#b8b8b8',
  '--color-zinc-700': '#cfcfcf',
  '--color-zinc-800': '#e0e0e0',
  '--color-zinc-900': '#ededed',
  '--color-zinc-950': '#f5f5f5',
  '--color-indigo-50': '#14213a',
  '--color-indigo-100': '#24395f',
  '--color-indigo-200': '#2c4a7a',
  '--color-indigo-300': '#3b5f99',
  '--color-indigo-400': '#60a5fa',
  '--color-indigo-500': '#60a5fa',
  '--color-indigo-600': '#60a5fa',
  '--color-indigo-700': '#93c5fd',
  '--color-indigo-800': '#bfdbfe',
  '--color-indigo-900': '#dbeafe',
  '--color-violet-50': '#221a3a',
  '--color-violet-200': '#3a2d66',
  '--color-violet-500': '#a78bfa',
  '--color-violet-600': '#c4b5fd',
  '--color-sky-400': '#60a5fa',
  '--color-sky-500': '#60a5fa',
  '--color-amber-50': '#2a2110',
  '--color-amber-200': '#5a4516',
  '--color-amber-700': '#fbbf24',
  '--color-amber-800': '#fcd34d',
  '--color-amber-900': '#fde68a',
  '--color-emerald-50': '#102318',
  '--color-emerald-200': '#1e4d2f',
  '--color-emerald-700': '#4ade80',
  '--color-emerald-800': '#86efac',
  '--color-red-50': '#2a1214',
  '--color-red-200': '#5f2428',
  '--color-red-600': '#f87171',
  '--color-red-700': '#fca5a5',
};

export function adminThemeInitialState(cookieTheme?: string | null): {
  mode: ThemeMode;
  resolved: 'light' | 'dark';
  isDark: boolean;
} {
  return initialThemeStateFromCookie(cookieTheme, 'system');
}

function declarations(variables: Record<string, string>): string {
  return Object.entries(variables)
    .map(([key, value]) => `${key}:${value};`)
    .join('');
}

export function adminThemeCss(): string {
  const lightVars: Record<string, string> = {
    ...haklexLight,
    ...colorHostVars(lightArticleColors),
    ...sharedFontVars,
    ...lightAdminVars,
    ...sharedAdminVars,
  };
  const darkVars: Record<string, string> = {
    ...haklexDark,
    ...colorHostVars(adminDarkColors),
    ...sharedFontVars,
    ...darkAdminVars,
    ...sharedAdminVars,
    ...darkTailwindVars,
  };

  // The dark selector outranks Haklex's bundled `:root.dark` rules regardless
  // of stylesheet order, so the admin palette always wins.
  return `:root{${declarations(lightVars)}color-scheme:light}html[data-theme='dark'].dark{${declarations(darkVars)}color-scheme:dark}`;
}
