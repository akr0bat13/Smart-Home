import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark' | 'system';

function useLocal<T>(key: string, initial: T) {
  const [value, set] = useState<T>(() => {
    try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? initial; } catch { return initial; }
  });
  useEffect(() => { localStorage.setItem(key, JSON.stringify(value)); }, [key, value]);
  return [value, set] as const;
}

export function applyTheme(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('sh.theme') as Theme) || 'system');
  useEffect(() => {
    localStorage.setItem('sh.theme', theme);
    applyTheme(theme);
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => theme === 'system' && applyTheme('system');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [theme]);
  return [theme, setTheme] as const;
}

export const useFavorites = () => useLocal<string[]>('sh.favorites', ['light-living', 'ac-tcl', 'ac-daikin-09', 'cam-living']);
export const useNotificationsEnabled = () => useLocal<boolean>('sh.notify', true);
