import { expect, test } from '@playwright/test';
import {
  carouselPage,
  countries,
  discoveries,
  readiness,
  remarkOf,
  rowProposal,
  type SlotLike,
  tone,
  weekGuests,
} from '../../src/pages/week/stats';

const slot = (position: number, over: Partial<SlotLike> = {}): SlotLike => ({
  position,
  covered: true,
  fixed: '',
  proposal_id: null,
  off_track: '',
  country: '',
  ...over,
});

test('readiness counts fixed meals and meals outside tracking as filled', () => {
  const slots = [
    slot(0, { fixed: 'Raviolis' }),
    slot(1, { proposal_id: 3 }),
    slot(2),
    slot(3, { covered: false }),
  ];
  expect(readiness(slots)).toEqual({ done: 2, total: 3, percent: 67 });
  expect(readiness([])).toEqual({ done: 0, total: 0, percent: 100 });
});

test('three colors of the counter', () => {
  expect([tone(0), tone(49), tone(50), tone(99), tone(100)]).toEqual([
    'danger',
    'danger',
    'primary',
    'primary',
    'success',
  ]);
});

test('a free meal shows the proposal planned there, never a bonus one', () => {
  const ps = [
    {
      id: 1,
      status: 'proposed' as const,
      bonus: true,
      planned_position: 2,
      recipe_status: null,
      source: 'base',
    },
    {
      id: 2,
      status: 'proposed' as const,
      bonus: false,
      planned_position: 2,
      recipe_status: null,
      source: 'known',
    },
  ];
  expect(rowProposal(slot(2), ps)?.id).toBe(2);
  expect(rowProposal(slot(2, { proposal_id: 9 }), ps)).toBeUndefined();
});

test('world tour: most frequent first, unknown country last', () => {
  const slots = [
    slot(0, { proposal_id: 1, country: 'JP' }),
    slot(1, { proposal_id: 2, country: '' }),
    slot(2, { fixed: 'Pizza', country: 'IT' }),
    slot(3, { proposal_id: 4, country: 'JP' }),
    slot(4, { country: 'FR' }), // nothing on it: not counted
  ];
  expect(countries(slots)).toEqual([
    { code: 'JP', count: 2 },
    { code: 'IT', count: 1 },
    { code: '', count: 1 },
  ]);
});

test('discoveries count placed dishes still to test', () => {
  const ps = [
    {
      id: 1,
      status: 'kept' as const,
      bonus: false,
      planned_position: 0,
      recipe_status: 'to_test',
      source: 'new',
    },
    {
      id: 2,
      status: 'kept' as const,
      bonus: false,
      planned_position: 1,
      recipe_status: 'validated',
      source: 'known',
    },
    {
      id: 3,
      status: 'proposed' as const,
      bonus: false,
      planned_position: 2,
      recipe_status: 'to_test',
      source: 'new',
    },
  ];
  expect(discoveries([slot(0, { proposal_id: 1 }), slot(1, { proposal_id: 2 })], ps)).toBe(1);
});

test('carousel page', () => {
  expect(carouselPage(0, 800)).toBe(0);
  expect(carouselPage(810, 800)).toBe(1);
});

test('R-WEEK-09: guests of the week, the highest number of the meals at home', () => {
  const meal = (guests: number, covered = true, guests_auto = true) => ({ guests, covered, guests_auto });
  expect(weekGuests([meal(3), meal(3), meal(6, false)])).toEqual({ value: 3, varies: false, auto: true });
  expect(weekGuests([meal(1), meal(3, true, false)])).toEqual({ value: 3, varies: true, auto: false });
  expect(weekGuests([])).toEqual({ value: 0, varies: false, auto: true });
});

test('engine remarks: a plain sentence from an older server stays readable', () => {
  expect(remarkOf('Trop de riz.')).toEqual({
    position: null,
    short: '',
    text: 'Trop de riz.',
    detail: 'Trop de riz.',
  });
  const r = { position: 2, short: 'Riz', text: 'Trop de riz.' };
  expect(remarkOf(r)).toBe(r);
});
