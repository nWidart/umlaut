// Light, dark or system theme: the setting is remembered per browser, and the resolved theme is
// set as `data-theme` on <html>, where styles.css picks its colour tokens from it.
import { useSyncExternalStore } from 'react';

export type ThemeSetting = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';

const KEY = 'umlaut.theme';
const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
const listeners = new Set<() => void>();

function load(): ThemeSetting {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    // storage unavailable: follow the system
  }
  return 'system';
}

let setting = load();

const resolve = (s: ThemeSetting): Theme => (s === 'system' ? (media?.matches ? 'dark' : 'light') : s);

function apply() {
  const theme = resolve(setting);
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  for (const l of listeners) l();
}

/** Applies the remembered theme and follows system changes; call once before the first render. */
export function initTheme() {
  apply();
  media?.addEventListener('change', () => { if (setting === 'system') apply(); });
}

export function setThemeSetting(s: ThemeSetting) {
  setting = s;
  try {
    localStorage.setItem(KEY, s);
  } catch {
    // storage unavailable: not remembered
  }
  apply();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

/** The theme setting and the theme it resolves to now. */
export function useTheme(): { setting: ThemeSetting; theme: Theme } {
  const s = useSyncExternalStore(subscribe, () => setting);
  const theme = useSyncExternalStore(subscribe, () => resolve(setting));
  return { setting: s, theme };
}
