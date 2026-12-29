import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

type ResolvedTheme = 'light' | 'dark';

function readTheme(): ResolvedTheme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme: ResolvedTheme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;
}

export default function ThemeToggle() {
  const [theme, setTheme] = useState<ResolvedTheme>('light');

  useEffect(() => {
    setTheme(readTheme());
  }, []);

  const label = theme === 'dark' ? '切换到浅色模式' : '切换到暗色模式';

  function toggle() {
    const next: ResolvedTheme = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    setTheme(next);
    try {
      localStorage.setItem('lumia-theme', next);
      document.cookie = `lumia-theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    } catch {
      // Theme switching still works for this page when storage is unavailable.
    }
    window.dispatchEvent(new CustomEvent('lumia:themechange', { detail: next }));
  }

  return (
    <button
      aria-label={label}
      className="icon-button theme-toggle"
      data-tooltip={label}
      data-theme-toggle
      onClick={toggle}
      type="button"
    >
      {theme === 'dark' ? <Sun size={17} strokeWidth={1.7} /> : <Moon size={17} strokeWidth={1.7} />}
    </button>
  );
}
