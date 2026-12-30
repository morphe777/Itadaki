import { useSyncExternalStore } from 'react';

/** R-VIEW-01: what this device is for. phone = « Itinérant », kitchen = « Cuisine », full = « Complet ». It chooses the
 * pages shown, never the rights: the address of a page always opens it. */
export const DISPLAYS = ['phone', 'kitchen', 'full'] as const;
export type Display = (typeof DISPLAYS)[number];
const KEY = 'itadaki-display';

/** Before any choice: a finger on a small screen, on a tablet, else a computer. */
export function guess(coarse: boolean, width: number, height: number): Display {
  if (!coarse) return 'full';
  if (Math.min(width, height) < 600) return 'phone';
  return Math.max(width, height) <= 1400 ? 'kitchen' : 'full';
}

function read(): Display {
  const saved = localStorage.getItem(KEY) as Display | null;
  if (saved && DISPLAYS.includes(saved)) return saved;
  return guess(window.matchMedia('(pointer: coarse)').matches, window.screen.width, window.screen.height);
}

let current = read();
const listeners = new Set<() => void>();
// The room of the bar at the bottom, for what floats above it (styles.css).
const mark = () => {
  document.documentElement.dataset.display = current;
};
mark();

export function setDisplay(display: Display) {
  localStorage.setItem(KEY, display);
  current = display;
  mark();
  for (const l of listeners) l();
}

export const useDisplay = (): Display =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
