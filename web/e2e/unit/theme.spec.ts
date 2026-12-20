import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const SRC = new URL('../../src/', import.meta.url);

test('theme: no colour written in a component, all of them are variables of styles.css', () => {
  const found: string[] = [];
  for (const file of readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file)) continue;
    let code = readFileSync(new URL(file, SRC), 'utf8');
    if (file.endsWith('pages/Week.tsx')) code = code.slice(0, code.indexOf('function PrintMenu')); // fixed, on paper
    for (const m of code.matchAll(/#[0-9a-fA-F]{6}\b|\brgba?\(|['"]#[0-9a-fA-F]{3}['"]/g))
      found.push(`${file}: ${m[0]}`);
  }
  expect(found).toEqual([]);
});

/** WCAG contrast of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, bl] = [1, 3, 5]
      .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('theme: texts keep an AA contrast, day and night', () => {
  const css = readFileSync(new URL('styles.css', SRC), 'utf8');
  const cut = css.indexOf(':root[data-theme="dark"]');
  const read = (text: string) =>
    Object.fromEntries(
      [...text.matchAll(/--((?:background-)?color-[a-z0-9-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]),
    );
  const day = read(css.slice(0, cut));
  const night = { ...day, ...read(css.slice(cut)) };
  const pairs = [
    ['color-foreground', 'color-background'],
    ['color-muted', 'color-surface'],
    ['color-muted', 'color-surface-sunken'],
    ['color-band-foreground', 'color-band'],
    ['color-primary', 'color-surface'],
    ['color-primary', 'color-primary-softer'],
    ['color-primary-foreground', 'background-color-primary'],
    ['color-bar-foreground', 'color-bar'],
    ['color-bar-active', 'color-bar'],
    ['color-espresso-foreground', 'color-espresso'],
    ['color-espresso-danger', 'color-espresso'],
    ['color-vivid', 'color-espresso'],
    ['color-success', 'color-success-soft'],
  ];
  for (const [name, theme] of [
    ['day', day],
    ['night', night],
  ] as const)
    for (const [text, back] of pairs)
      expect(contrast(theme[text], theme[back]), `${name}: ${text} on ${back}`).toBeGreaterThanOrEqual(4.5);
});
