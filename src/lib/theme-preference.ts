export type ResolvedTheme = 'light' | 'dark';
export type ThemeMode = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY = 'lumia-theme';
export const THEME_COOKIE_NAME = 'lumia-theme';
export const THEME_EVENT = 'lumia:themechange';
export const THEME_MODES: readonly ThemeMode[] = ['light', 'dark', 'system'];

export const NEXT_THEME_MODE: Record<ThemeMode, ThemeMode> = {
  light: 'dark',
  dark: 'system',
  system: 'light',
};

export function normalizeThemeMode(value: unknown): ThemeMode | null {
  return value === 'light' || value === 'dark' || value === 'system' ? value : null;
}

export function resolveThemeMode(mode: ThemeMode): ResolvedTheme {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function initialThemeFromMode(mode: ThemeMode): ResolvedTheme {
  return mode === 'dark' ? 'dark' : 'light';
}

export function initialThemeStateFromCookie(
  cookieValue: string | null | undefined,
  fallback: ThemeMode = 'system',
): { mode: ThemeMode; resolved: ResolvedTheme; isDark: boolean } {
  const mode = normalizeThemeMode(cookieValue) ?? fallback;
  const resolved = initialThemeFromMode(mode);
  return { mode, resolved, isDark: resolved === 'dark' };
}

export function readThemeModeFromRoot(): ThemeMode {
  if (typeof document === 'undefined') return 'system';
  return normalizeThemeMode(document.documentElement.dataset.themeMode) ?? 'system';
}

export function readResolvedThemeFromRoot(): ResolvedTheme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function applyThemeMode(mode: ThemeMode, notify = true): ResolvedTheme {
  const resolved = resolveThemeMode(mode);
  const root = document.documentElement;
  root.dataset.themeMode = mode;
  root.dataset.theme = resolved;
  root.dataset.adminTheme = resolved;
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
  if (notify) {
    window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: resolved }));
  }
  return resolved;
}

export function persistThemeMode(mode: ThemeMode): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Theme switching still works for this page when storage is unavailable.
  }
  try {
    document.cookie = `${THEME_COOKIE_NAME}=${mode}; Path=/; Max-Age=31536000; SameSite=Lax`;
  } catch {
    // Cookies can be blocked; the in-page theme still applies.
  }
}

export function syncEmbeddedThemeRoots(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('[data-theme]').forEach((element) => {
    if (element === document.documentElement) return;
    element.setAttribute('data-theme', resolved);
  });
}
