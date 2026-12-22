import { useSyncExternalStore } from 'react';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';

export type Theme = 'light' | 'dark' | 'system';
interface Prefs { theme: Theme; notify: boolean; favorites: string[] }

const KEY = 'sh.prefs';
const defaults: Prefs = { theme: 'system', notify: true, favorites: ['light-living', 'ac-tcl', 'ac-daikin-09', 'cam-living'] };
const listeners = new Set<() => void>();

function load(): Prefs {
  try { return { ...defaults, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) }; } catch { return defaults; }
}
let state = load();

export function applyTheme(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelectorAll('meta[name=theme-color]').forEach((m) => m.setAttribute('content', dark ? '#141618' : '#f5f6f7')); // explicit choice beats the OS media query
  localStorage.setItem('sh.theme', theme); // read by theme-init.js before first paint
  // Android bars: the app theme can differ from the phone's, so set the icon colour explicitly.
  if (Capacitor.isNativePlatform()) void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
}

export function setPrefs(patch: Partial<Prefs>) {
  state = { ...state, ...patch };
  localStorage.setItem(KEY, JSON.stringify(state));
  if (patch.theme) applyTheme(patch.theme);
  listeners.forEach((l) => l());
}
export const getPrefs = () => state;
export const subscribePrefs = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };

const usePrefs = () => useSyncExternalStore(subscribePrefs, getPrefs);
export const useTheme = () => [usePrefs().theme, (theme: Theme) => setPrefs({ theme })] as const;
export const useFavorites = () => [usePrefs().favorites, (favorites: string[]) => setPrefs({ favorites })] as const;
export const useNotificationsEnabled = () => [usePrefs().notify, (notify: boolean) => setPrefs({ notify })] as const;

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => state.theme === 'system' && applyTheme('system'));
applyTheme(state.theme);
