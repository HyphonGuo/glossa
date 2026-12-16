import { useEffect, useState } from 'react';
import type { ThemeMode } from '../../core/settings';

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * Resolves `ThemeMode` ('system' | 'light' | 'dark') reactively and optionally applies
 * the `.dark` class to `document.documentElement` for extension pages.
 */
export function useResolvedDarkMode(theme: ThemeMode, syncDocumentRoot = false): boolean {
  const [systemDark, setSystemDark] = useState<boolean>(getSystemPrefersDark);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const isDark = theme === 'dark' || (theme === 'system' && systemDark);

  useEffect(() => {
    if (!syncDocumentRoot || typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark, syncDocumentRoot]);

  return isDark;
}
