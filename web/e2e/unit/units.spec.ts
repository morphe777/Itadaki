import { expect, test } from '@playwright/test';
import { matching, rightUnit } from '../../src/lib/units';

const UNITS = ['g', 'kg', 'ml', 'cl', 'l', 'c. à s.', 'c. à c.', 'pièce', 'gousse', 'pincée', 'cube'];

test('R-UNIT-01: what is typed leads to a unit of the list', () => {
  expect(matching('', UNITS)).toEqual(UNITS);
  expect(matching('g', UNITS)).toEqual(['g', 'gousse']); // the exact one first
  expect(matching('c', UNITS)).toEqual(['cl', 'c. à s.', 'c. à c.', 'cube']);
  expect(matching('pi', UNITS)).toEqual(['pièce', 'pincée']);
  expect(matching('botte', UNITS)).toEqual([]);
});

test('R-UNIT-01: the right spelling is named only when it is sure', () => {
  for (const typed of ['c a s', 'c. à soupe', 'cuillères à soupe', 'cs'])
    expect(rightUnit(typed, UNITS)).toBe('c. à s.');
  expect(rightUnit('cuillère à café', UNITS)).toBe('c. à c.');
  expect(rightUnit('Gousses', UNITS)).toBe('gousse');
  expect(rightUnit('gou', UNITS)).toBe(''); // offered in the list, not a spelling mistake
  expect(rightUnit('botte', UNITS)).toBe('');
});
