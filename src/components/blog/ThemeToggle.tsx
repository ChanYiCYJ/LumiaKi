import { Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { DEFAULT_LOCALE, type Locale } from '@/i18n/config';
import { getT } from '@/i18n';

type ResolvedTheme = 'light' | 'dark';
type ThemeMode = 'light' | 'dark' | 'system';

const NEXT_MODE: Record<ThemeMode, ThemeMode> = {
  light: 'dark',
  dark: 'system',
  system: 'light',
};

const MODE_KEYS: Record<ThemeMode, 'theme.light' | 'theme.dark' | 'theme.system'> = {
  light: 'theme.light',
  dark: 'theme.dark',
  system: 'theme.system',
};

function readTheme(): ResolvedTheme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function readMode(): ThemeMode {
  const value = document.documentElement.dataset.themeMode;
  return value === 'light' || value === 'dark' || value === 'system' ? value : 'system';
}

function resolveMode(mode: ThemeMode): ResolvedTheme {
  if (mode === 'light' || mode === 'dark') return mode;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyMode(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveMode(mode);
  const root = document.documentElement;
  root.dataset.themeMode = mode;
  root.dataset.theme = resolved;
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
  return resolved;
}

export default function ThemeToggle({
  variant = 'icon',
  locale = DEFAULT_LOCALE,
}: {
  variant?: 'icon' | 'mobile';
  locale?: Locale;
}) {
  const t = getT(locale);
  const [mode, setMode] = useState<ThemeMode>('system');
  const transitionIdRef = useRef(0);

  useEffect(() => {
    setMode(readMode());
    const onThemeChange = () => setMode(readMode());
    window.addEventListener('lumia:themechange', onThemeChange);
    return () => window.removeEventListener('lumia:themechange', onThemeChange);
  }, []);

  const nextMode = NEXT_MODE[mode];
  const modeLabel = t(MODE_KEYS[mode]);
  const nextLabel = t(MODE_KEYS[nextMode]);
  const label = t('theme.label', { current: modeLabel, next: nextLabel });
  const tooltip = t('theme.tooltip', { next: nextLabel });

  function toggle(event: React.MouseEvent<HTMLButtonElement>) {
    const currentMode = readMode();
    const next = NEXT_MODE[currentMode];
    const currentResolved = readTheme();
    const nextResolved = resolveMode(next);
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const commit = () => {
      const resolved = applyMode(next);
      setMode(next);
      try {
        localStorage.setItem('lumia-theme', next);
        document.cookie = `lumia-theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
      } catch {
        // Theme switching still works for this page when storage is unavailable.
      }
      window.dispatchEvent(new CustomEvent('lumia:themechange', { detail: resolved }));
    };

    if (
      nextResolved === currentResolved ||
      reduceMotion ||
      typeof document.startViewTransition !== 'function'
    ) {
      commit();
      return;
    }

    // The new theme is revealed by a circular clip that grows from the button
    // (see `lumia-theme-reveal` in motion.css).
    const root = document.documentElement;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    root.style.setProperty('--theme-reveal-x', `${x}px`);
    root.style.setProperty('--theme-reveal-y', `${y}px`);
    root.style.setProperty('--theme-reveal-radius', `${radius + 8}px`);
    root.classList.add('theme-transitioning');

    const transitionId = ++transitionIdRef.current;
    const cleanup = () => {
      if (transitionIdRef.current !== transitionId) return;
      root.classList.remove('theme-transitioning');
    };

    const transition = document.startViewTransition(() => {
      // React islands (article code blocks, mermaid, labels) read the theme via
      // state, so flush them before the browser captures the new snapshot.
      flushSync(commit);
    });
    transition.finished.then(cleanup, cleanup);
  }

  const icon = (size: number) => (
    <span aria-hidden="true" className="theme-toggle-icon">
      <Sun className="theme-icon theme-icon-sun" size={size} strokeWidth={1.7} />
      <Moon className="theme-icon theme-icon-moon" size={size} strokeWidth={1.7} />
      <Monitor className="theme-icon theme-icon-system" size={size} strokeWidth={1.7} />
    </span>
  );

  if (variant === 'mobile') {
    return (
      <button
        aria-label={label}
        className="mobile-nav-tool mobile-nav-tool--icon theme-toggle"
        data-theme-toggle
        onClick={toggle}
        title={label}
        type="button"
      >
        {icon(16)}
      </button>
    );
  }

  return (
    <button
      aria-label={label}
      className="icon-button theme-toggle"
      data-tooltip={tooltip}
      data-theme-toggle
      onClick={toggle}
      type="button"
    >
      {icon(17)}
    </button>
  );
}
