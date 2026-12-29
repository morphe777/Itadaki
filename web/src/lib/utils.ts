import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Local date (Europe/Paris shown by the browser) as YYYY-MM-DD, without going through UTC. */
export function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseIsoDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s: string, days: number): string {
  const d = parseIsoDate(s);
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

/** Without accents nor capitals, to search. */
export const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Every search of a list: each word typed is somewhere in the text, in any order. */
export const found = (q: string, text: string) => {
  const inside = plain(text);
  return plain(q)
    .split(/\s+/)
    .every((w) => inside.includes(w));
};

export function formatQty(q: number | null): string {
  if (q === null) return '';
  return Number.isInteger(q) ? String(q) : String(Math.round(q * 100) / 100);
}

/** A date shown to the user: day/month/year in Paris time, in the app language. */
export function formatDate(iso: string, lang: 'fr' | 'en'): string {
  return new Date(iso).toLocaleDateString(lang === 'en' ? 'en-GB' : 'fr-FR', { timeZone: 'Europe/Paris' });
}

/** Names as the bullets of a tooltip, twelve at most, then how many are left. */
export function bullets(names: string[], more: (n: number) => string): string {
  const lines = names.slice(0, 12).map((n) => `- ${n}`);
  if (names.length > 12) lines.push(more(names.length - 12));
  return lines.join('\n');
}
