import { expect, test } from '@playwright/test';
import type { ShoppingItem, ShoppingList, Slot, Week } from '../../src/lib/api';
import { withQueue } from '../../src/lib/queue';
import { byAisle } from '../../src/pages/pocket/aisles';
import { isPast, mealsOf, nextMeal } from '../../src/pages/pocket/meals';

const item = (id: number, name: string, category = '', more: Partial<ShoppingItem> = {}): ShoppingItem => ({
  ...{ id, name, category, quantity: null, unit: '', origin: 'menu', detail: '', bought: false },
  ...more,
});
const list = (items: ShoppingItem[], ignored: number[] = []) =>
  ({
    ...{ week_id: 7, generated_at: '2026-12-29T10:00:00', received_at: null },
    ...{ categories: ['Fruits', 'Frais'], items },
    products: { lines: Object.fromEntries(ignored.map((i) => [i, { ignored: true }])) },
  }) as unknown as ShoppingList;

test('R-SHOP-08: the aisles come in the order of Administration, then the others, then no aisle', () => {
  const l = list([
    item(1, 'Ail'),
    item(2, 'Lait', 'Frais'),
    item(3, 'Vis', 'Bricolage'),
    item(4, 'Poire', 'Fruits'),
  ]);
  expect(byAisle(l).aisles.map((a) => a.name)).toEqual(['Fruits', 'Frais', 'Bricolage', '']);
});

test('R-SHOP-08: what is bought leaves « left », what is at home is never counted', () => {
  const l = list(
    [item(1, 'Lait', 'Frais', { bought: true }), item(2, 'Beurre', 'Frais'), item(3, 'Sel', 'Frais')],
    [3],
  );
  const left = byAisle(l, true);
  expect([left.left, left.total]).toEqual([1, 2]);
  expect(left.aisles.flatMap((a) => a.items.map((i) => i.name))).toEqual(['Beurre']);
  expect(byAisle(l).aisles.map((a) => [a.home, a.items.length])).toEqual([
    [false, 2],
    [true, 1],
  ]);
});

test('R-OFF-01: what waits on the phone is shown as done, in the order it was done', () => {
  const before = list([item(1, 'Lait'), item(2, 'Beurre')]);
  const after = withQueue(before, [
    { at: 10, tag: { kind: 'received', week: 7, items: [1, 2], received: true } },
    { at: 11, tag: { kind: 'bought', week: 7, item: 2, bought: false } },
    { at: 12, tag: { kind: 'line', week: 7, name: 'Pain' } },
    { at: 13, tag: { kind: 'line', week: 7, name: 'beurre' } }, // already there
    { at: 14, tag: { kind: 'bought', week: 8, item: 1, bought: false } }, // another week
    { at: 15, tag: { kind: 'next', name: 'Sel' } },
  ]);
  expect(after.items.map((i) => [i.id, i.name, i.bought])).toEqual([
    [1, 'Lait', true],
    [2, 'Beurre', false],
    [-12, 'Pain', false],
  ]);
  expect(after.received_at).toBe(new Date(10).toISOString());
  expect(before.items[0].bought).toBe(false);
});

const slot = (id: number, day: string, meal: 'lunch' | 'dinner', more: Partial<Slot> = {}) =>
  ({
    ...{ id, position: id, day, meal, covered: true, off_track: '', fixed: '', fixed_recipe_id: null },
    ...{ photo_url: '', proposal_id: null, guests: 2, lunchboxes: 0, lunchbox_from: null },
    ...more,
  }) as unknown as Slot;

test('R-WEEK-12: the next meal has something to cook, and is not over', () => {
  const w = {
    proposals: [{ id: 9, label: 'Gratin', minutes: 30 }],
    slots: [
      slot(1, '2026-12-30', 'lunch', { proposal_id: 9 }),
      slot(2, '2026-12-30', 'dinner', { off_track: 'Restaurant' }),
      slot(3, '2026-12-31', 'lunch', { covered: false, lunchboxes: 2, lunchbox_from: 1 }),
      slot(4, '2026-12-31', 'dinner', { fixed: 'Pizza', fixed_recipe_id: 3 }),
      slot(5, '2027-01-01', 'lunch', { covered: false }),
    ],
  } as unknown as Week;
  const meals = mealsOf(w);
  expect(meals.map((m) => [m.kind, m.label])).toEqual([
    ['dish', 'Gratin'],
    ['off', 'Restaurant'],
    ['work', 'Gratin'],
    ['fixed', 'Pizza'],
  ]);
  expect(nextMeal(meals, { today: '2026-12-30', meal: 'lunch' })?.label).toBe('Gratin');
  expect(nextMeal(meals, { today: '2026-12-30', meal: 'dinner' })?.label).toBe('Pizza');
  expect(nextMeal(meals, { today: '2027-01-01', meal: 'lunch' })).toBeUndefined();
  expect(isPast(w.slots[0], { today: '2026-12-30', meal: 'lunch' })).toBe(false);
});
