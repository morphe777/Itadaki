import { expect, test } from '@playwright/test';
import { keep, NO_FILTER } from '../../src/pages/recipes/filters';

const dish = {
  ...{ status: 'again', country: 'JP', tags: ['rapide', 'riz'], equipment: ['Wok'] },
  ...{ minutes: 25, effort: 'normal' },
};
const shown = ['again', 'improve'];

test('filters add up: every one must hold', () => {
  expect(keep(dish, NO_FILTER, shown)).toBe(true);
  expect(
    keep(dish, { ...NO_FILTER, country: 'JP', tag: 'riz', equipment: 'Wok', minutes: '30' }, shown),
  ).toBe(true);
  expect(keep(dish, { ...NO_FILTER, country: 'JP', tag: 'four' }, shown)).toBe(false);
  expect(keep(dish, { ...NO_FILTER, effort: 'normal' }, shown)).toBe(true);
  expect(keep(dish, { ...NO_FILTER, effort: 'simple' }, shown)).toBe(false);
});

test('an unknown time or effort does not fit under a limit', () => {
  const unknown = { ...dish, minutes: null, effort: '' };
  expect(keep(unknown, NO_FILTER, shown)).toBe(true);
  expect(keep(unknown, { ...NO_FILTER, minutes: '90' }, shown)).toBe(false);
  expect(keep(unknown, { ...NO_FILTER, effort: 'normal' }, shown)).toBe(false);
});

test('R-RATE-02: failed dishes are seen only when asked for', () => {
  const failed = { ...dish, status: 'failed' };
  expect(keep(failed, NO_FILTER, shown)).toBe(false);
  expect(keep(failed, { ...NO_FILTER, status: 'failed' }, shown)).toBe(true);
});
