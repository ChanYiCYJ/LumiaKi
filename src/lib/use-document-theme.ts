import { useEffect, useState } from 'react';

import {
  THEME_EVENT,
  readResolvedThemeFromRoot,
  type ResolvedTheme,
} from './theme-preference';

/**
 * Keeps an island's resolved theme in sync with the document. Public pages
 * render with the request's saved theme, then follow the in-page toggle and
 * the system preference listener installed by BaseHead.
 */
export function useDocumentTheme(
  initialTheme: ResolvedTheme,
  enabled = true,
): ResolvedTheme {
  const [theme, setTheme] = useState<ResolvedTheme>(initialTheme);

  useEffect(() => {
    if (!enabled) return;

    const sync = () => setTheme(readResolvedThemeFromRoot());
    sync();
    window.addEventListener(THEME_EVENT, sync);
    // BaseHead applies the saved theme after a ClientRouter swap without
    // dispatching THEME_EVENT; observing the root covers that path too.
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });

    return () => {
      window.removeEventListener(THEME_EVENT, sync);
      observer.disconnect();
    };
  }, [enabled]);

  return enabled ? theme : initialTheme;
}
