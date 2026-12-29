import { useSyncExternalStore } from 'react';

import {
  THEME_EVENT,
  readResolvedThemeFromRoot,
  type ResolvedTheme,
} from './theme-preference';

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(THEME_EVENT, onChange);
  return () => window.removeEventListener(THEME_EVENT, onChange);
}

function getClientSnapshot(): ResolvedTheme {
  return readResolvedThemeFromRoot();
}

export function useResolvedTheme(serverTheme: ResolvedTheme = 'light'): ResolvedTheme {
  return useSyncExternalStore(subscribe, getClientSnapshot, () => serverTheme);
}
