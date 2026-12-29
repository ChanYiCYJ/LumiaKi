import { Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import {
  NEXT_THEME_MODE,
  THEME_EVENT,
  applyThemeMode,
  persistThemeMode,
  readResolvedThemeFromRoot,
  readThemeModeFromRoot,
  resolveThemeMode,
  syncEmbeddedThemeRoots,
  type ThemeMode,
} from '@/lib/theme-preference';

const MODE_LABELS: Record<ThemeMode, string> = {
  light: '浅色模式',
  dark: '深色模式',
  system: '跟随系统',
};

export default function AdminThemeToggle({
  className = '',
  variant = 'admin',
}: {
  className?: string;
  variant?: 'admin' | 'studio';
}) {
  const [mode, setMode] = useState<ThemeMode>('system');
  const transitionIdRef = useRef(0);

  useEffect(() => {
    setMode(readThemeModeFromRoot());
    const onThemeChange = () => setMode(readThemeModeFromRoot());
    window.addEventListener(THEME_EVENT, onThemeChange);
    return () => window.removeEventListener(THEME_EVENT, onThemeChange);
  }, []);

  const nextMode = NEXT_THEME_MODE[mode];
  const label = `当前${MODE_LABELS[mode]}，切换到${MODE_LABELS[nextMode]}`;

  function toggle(event: React.MouseEvent<HTMLButtonElement>) {
    const currentMode = readThemeModeFromRoot();
    const next = NEXT_THEME_MODE[currentMode];
    const currentResolved = readResolvedThemeFromRoot();
    const nextResolved = resolveThemeMode(next);
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const commit = () => {
      const resolved = applyThemeMode(next);
      syncEmbeddedThemeRoots(resolved);
      persistThemeMode(next);
      setMode(next);
    };

    if (
      nextResolved === currentResolved ||
      reduceMotion ||
      typeof document.startViewTransition !== 'function'
    ) {
      commit();
      return;
    }

    // Reuse the public circular reveal growing from the clicked button.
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
      flushSync(commit);
    });
    transition.finished.then(cleanup, cleanup);
  }

  const baseClass = variant === 'studio' ? 'studio-icon-btn' : 'admin-icon-btn';

  return (
    <button
      aria-label={label}
      className={`${baseClass} admin-theme-toggle theme-toggle${className ? ` ${className}` : ''}`}
      data-theme-toggle
      onClick={toggle}
      title={label}
      type="button"
    >
      <span aria-hidden="true" className="theme-toggle-icon">
        <Sun className="theme-icon theme-icon-sun" size={17} strokeWidth={1.7} />
        <Moon className="theme-icon theme-icon-moon" size={17} strokeWidth={1.7} />
        <Monitor className="theme-icon theme-icon-system" size={17} strokeWidth={1.7} />
      </span>
    </button>
  );
}
