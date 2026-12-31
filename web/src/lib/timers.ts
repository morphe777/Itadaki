import { useSyncExternalStore } from 'react';
import type { StepLine } from '@/components/Steps';

/** Where a timer was started: the address of its step in the kitchen. */
export interface Dish {
  week?: number;
  slot?: number;
  recipe?: number;
  guests?: number;
}

/** R-COOK-05: a timer of the kitchen, kept on this device with the time it ends at: it goes on when the page is left,
 * reloaded or closed. */
export interface CookTimer {
  id: string;
  dish: Dish;
  title: string;
  step: number;
  /** Which duration of the step: two equal ones are two timers. */
  rank: number;
  /** What it is for (R-COOK-04), and the rest of it. */
  name: string;
  detail: string;
  /** « Viande, étape 3 sur 7 », and the whole step, for its alarm. */
  where: string;
  lines: StepLine[];
  minutes: number;
  ends: number;
}

const KEY = 'itadaki-timers';
const FORGOTTEN = 12 * 3600_000; // an alarm nobody answered: it no longer means anything half a day later

function read(): CookTimer[] {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '[]') as CookTimer[];
    return kept.filter((t) => t.ends > Date.now() - FORGOTTEN);
  } catch (e) {
    console.warn('timers not read', e);
    return [];
  }
}

let timers = read();
const listeners = new Set<() => void>();
const set = (next: CookTimer[], keep = true) => {
  timers = [...next].sort((a, b) => a.ends - b.ends);
  if (keep)
    try {
      localStorage.setItem(KEY, JSON.stringify(timers));
    } catch (e) {
      console.warn('timers not kept on this device', e); // they go on as long as the page is open
    }
  for (const l of listeners) l();
};
// Another tab of the app started or stopped one.
window.addEventListener('storage', (e) => e.key === KEY && set(read(), false));

export const useTimers = (): CookTimer[] =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => timers,
  );

export const sameDish = (a: Dish, b: Dish) => a.week === b.week && a.slot === b.slot && a.recipe === b.recipe;

/** To call from a click: a browser lets a page make a sound only after one. */
export function startTimer(timer: Omit<CookTimer, 'id' | 'ends'>) {
  prepareSound();
  const now = Date.now();
  set([
    ...timers,
    { ...timer, id: `${now}-${timer.step}-${timer.rank}`, ends: now + timer.minutes * 60_000 },
  ]);
}
export const stopTimer = (id: string) => set(timers.filter((t) => t.id !== id));
/** « Encore 2 min »: the same one goes on. */
export const extendTimer = (id: string, minutes: number) => {
  prepareSound();
  set(timers.map((t) => (t.id === id ? { ...t, ends: Date.now() + minutes * 60_000 } : t)));
};

/** Seconds left, below zero once it rings. */
export const secondsLeft = (t: CookTimer, now: number) => Math.ceil((t.ends - now) / 1000);

/** « 8:32 », « 1:04:10 » */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

let sound: AudioContext | null = null;
export function prepareSound() {
  try {
    sound ??= new AudioContext();
    if (sound.state !== 'running') sound.resume().catch((e) => console.warn('sound refused', e));
  } catch (e) {
    console.warn('no sound on this device', e);
  }
}

/** Two notes, and the phone vibrates. */
export function ring() {
  navigator.vibrate?.([300, 150, 300]);
  prepareSound();
  if (!sound) return;
  for (const [n, pitch] of [880, 1175].entries()) {
    const osc = sound.createOscillator();
    const gain = sound.createGain();
    const at = sound.currentTime + n * 0.25;
    osc.frequency.value = pitch;
    gain.gain.setValueAtTime(0.35, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.22);
    osc.connect(gain).connect(sound.destination);
    osc.start(at);
    osc.stop(at + 0.23);
  }
}
