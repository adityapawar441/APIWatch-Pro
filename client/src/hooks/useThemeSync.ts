import { useEffect, useState } from 'react';
import { useAppSelector } from '../store/hooks';
import type { ThemeMode } from '../store/uiSlice';

export function resolveTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'dark' || mode === 'light') {
    return mode;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function useThemeSync(): 'dark' | 'light' {
  const themeMode = useAppSelector((state) => state.ui.themeMode);
  const [resolved, setResolved] = useState<'dark' | 'light'>(() => resolveTheme(themeMode));

  useEffect(() => {
    const apply = () => {
      const next = resolveTheme(themeMode);
      const root = document.documentElement;
      root.classList.remove('light', 'dark');
      root.classList.add(next);
      setResolved(next);
    };

    apply();

    if (themeMode !== 'system') {
      return undefined;
    }

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [themeMode]);

  return resolved;
}
