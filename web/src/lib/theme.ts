import { useSyncExternalStore } from 'react';

/** Auto (follows the device, even when it changes), day or night. Kept on this device. */
export type Theme = 'auto' | 'light' | 'dark';
export const NEXT: Record<Theme, Theme> = { auto: 'light', light: 'dark', dark: 'auto' };
const night = window.matchMedia('(prefers-color-scheme: dark)');
const saved = localStorage.getItem('theme');
let theme: Theme = saved === 'light' || saved === 'dark' ? saved : 'auto';
const listeners = new Set<() => void>();

function apply() {
  const dark = theme === 'dark' || (theme === 'auto' && night.matches);
  if (dark) document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
}
night.addEventListener('change', apply);

function setTheme(next: Theme) {
  if (next === 'auto') localStorage.removeItem('theme');
  else localStorage.setItem('theme', next);
  theme = next;
  apply();
  for (const l of listeners) l();
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const now = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => theme,
  );
  return [now, setTheme];
}
