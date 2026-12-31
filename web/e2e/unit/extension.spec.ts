import { expect, test } from '@playwright/test';
// @ts-expect-error plain JavaScript, without types
import { compare } from '../../../extension/check.js';
// @ts-expect-error plain JavaScript, without types
import { fillOne } from '../../../extension/fill.js';
// @ts-expect-error plain JavaScript, without types
import { cartOf } from '../../../extension/list.js';
// @ts-expect-error plain JavaScript, without types
import { adopt, estimate, judge, numberIn, resultOf, sort } from '../../../extension/steps.js';

// The filling alone, without a browser: a store that answers at once, and a clock that only counts the waits.
const item = { ids: [1], ean: '1', name: 'Riz', brand: 'Dodu', url: '', packs: 1, lines: ['riz long'] };
const never = () => Promise.reject(new Error('nothing to ask'));

/** pages: what each page opened shows, the last one again and again. */
function store(pages: { state: string; count?: number; qty?: number | null; canAdd?: boolean }[]) {
  const shop = {
    waited: 0,
    opened: 0,
    clicks: 0,
    origin: 'https://store.example.test',
    search: (words: string) => `https://store.example.test/s?q=${words}`,
    total: (_: string, packs: number) => packs,
    sleep: async (ms: number) => {
      shop.waited += ms;
    },
    go: async () => {
      shop.opened++;
    },
    look: async () => {
      const page = pages[Math.min(shop.opened, pages.length) - 1];
      return shop.clicks ? { ...page, qty: shop.clicks } : page;
    },
    click: async () => {
      shop.clicks++;
      return true;
    },
    list: async () => [],
    match: async () => ({ auto: null, choices: [] }),
  };
  return shop;
}

test('R-CART-08: a product not sold is given up in a few seconds', async () => {
  const others = store([{ state: 'other', count: 12 }]);
  expect((await fillOne(item, others, never)).result).toBe('notFound');
  expect(others.opened).toBe(3); // the barcode, the name, the name on the list
  expect(others.waited).toBeLessThanOrEqual(5_000);
  const nothing = store([{ state: 'empty', count: 0 }]);
  expect((await fillOne(item, nothing, never)).result).toBe('notFound');
  expect(nothing.waited).toBeLessThanOrEqual(10_000);
});

test('R-CART-08: a page still filling up is waited for', async () => {
  let looks = 0;
  const shop = store([{ state: 'other', count: 1 }]);
  shop.look = async () => {
    looks++;
    if (shop.clicks) return { state: 'here', qty: shop.clicks };
    return looks < 9 ? { state: 'other', count: looks } : { state: 'here', qty: 0, canAdd: true };
  };
  expect((await fillOne(item, shop, never)).result).toBe('ok');
  expect(shop.opened).toBe(1);
});

/** A store that shows a new number at once, but keeps it only `late` ms after: lost when the page is left before. */
function lateStore(late: number, most = 99) {
  const shop = {
    ...store([]),
    kept: 0,
    shown: 0,
    changed: 0,
    keep: () => {
      if (shop.waited - shop.changed >= late) shop.kept = shop.shown;
    },
    go: async () => {
      shop.keep();
      shop.shown = shop.kept;
      shop.opened++;
    },
    look: async () => ({ state: 'here', qty: shop.shown, canAdd: true }),
    click: async (action: string) => {
      if (action === 'plus' && shop.shown >= most) return false;
      shop.shown++;
      if (action === 'add') shop.kept = 1;
      shop.changed = shop.waited;
      return true;
    },
    sleep: async (ms: number) => {
      shop.waited += ms;
    },
  };
  return shop;
}

test('R-CART-09: several packs are read again on a fresh page, what the store did not keep is asked again', async () => {
  const slow = lateStore(1_000);
  expect(await fillOne({ ...item, packs: 2 }, slow, never)).toMatchObject({ result: 'ok', qty: 2 });
  await slow.go(); // the next product
  expect(slow.kept).toBe(2);
  // Never kept: said as it is, not as it was shown.
  const lost = lateStore(60_000);
  expect(await fillOne({ ...item, packs: 2 }, lost, never)).toMatchObject({ result: 'partial', qty: 1 });
  // Two only in stock.
  const short = lateStore(0, 2);
  expect(await fillOne({ ...item, packs: 3 }, short, never)).toMatchObject({ result: 'partial', qty: 2 });
  // One pack: no other page.
  const one = lateStore(0);
  expect((await fillOne(item, one, never)).result).toBe('ok');
  expect(one.opened).toBe(1);
});

test('R-CART-11: the cart is compared with the list, whatever the zeros before a barcode', () => {
  const list = {
    ready: [
      { ean: '0300', name: 'Riz', packs: 2 },
      { ean: '301', name: 'Lait', packs: 6 },
      { ean: '302', name: 'Sel', packs: 1 },
      { ean: '303', name: 'Thé', packs: 1 },
    ],
    missing: [{ ids: [9], lines: ['éponges'] }],
  };
  const found = [
    { ean: '300', name: 'Riz', qty: 2 },
    { ean: '301', name: 'Lait', qty: 5 },
    { ean: '303', name: 'Thé', qty: null },
    { ean: '400', name: 'Éponge verte', qty: 1 },
    { ean: '401', name: 'Conseillé', qty: 0 },
  ];
  const gaps = compare(list, found);
  expect(gaps.fine).toBe(1);
  expect(gaps.absent.map((x: { name: string }) => x.name)).toEqual(['Sel']);
  expect(gaps.other).toMatchObject([{ item: { name: 'Lait' }, qty: 5 }]);
  expect(gaps.unread.map((x: { name: string }) => x.name)).toEqual(['Thé']);
  expect(gaps.extra.map((x: { name: string }) => x.name)).toEqual(['Éponge verte']);
});

test('R-LAST-07: a product that counts alone is not replaced by one the store is known to sell', () => {
  const products = [
    { id: 1, ean: '1', name: 'A', brand: '', offers: [] },
    { id: 2, ean: '2', name: 'B', brand: '', offers: [{ store_id: 'carrefour', url: '' }] },
  ];
  const list = (alone: boolean) => ({
    items: [{ id: 5, name: 'savon' }],
    products: {
      lines: { 5: { choices: products.map((p) => ({ product_id: p.id, packs: 1, sure: true, alone })) } },
    },
  });
  expect(cartOf(list(false), products, 'carrefour').ready[0].name).toBe('B');
  expect(cartOf(list(true), products, 'carrefour').ready[0].name).toBe('A');
});

const lines = () => ({
  ready: [
    { ids: [1], ean: '0300', name: 'Riz', packs: 2, price: 1.5 },
    { ids: [2, 3], ean: '301', name: 'Lait', packs: 6, price: null },
    { ids: [4], ean: '302', name: 'Sel', packs: 1, price: 1 },
  ],
  missing: [
    { ids: [8], lines: ['ail'] },
    { ids: [9], lines: ['éponges'] },
  ],
});
const names = (x: { name?: string; lines?: string[] }[]) => x.map((i) => i.name ?? i.lines?.[0]);

test('R-CART-12: a line is at one place only, and all of them make the list', () => {
  const list = lines();
  const state = {
    aside: [4],
    results: {
      1: { result: 'ok', qty: 2, packs: 2 },
      2: { result: 'choose', packs: 6, choices: [{}] },
      8: { result: 'hand', qty: 1, packs: null, ean: '900', name: 'Ail violet' },
    },
  };
  const places = sort(list, state);
  expect(names(places.cart)).toEqual(['Riz', 'ail']);
  expect(names(places.settle)).toEqual(['Lait', 'éponges']); // a line without a product is to be settled
  expect(names(places.aside)).toEqual(['Sel']);
  expect(places.add).toEqual([]);
  // More packs are wanted since: to add again. Fewer: what is in the cart stays there.
  list.ready[0].packs = 3;
  expect(names(sort(list, state).add)).toEqual(['Riz']);
  list.ready[0].packs = 1;
  expect(names(sort(list, state).cart)).toEqual(['Riz', 'ail']);
});

test('R-CART-12: a product chosen instead takes the number of packs of its own line', () => {
  const results = { 4: { result: 'ok', qty: 1, packs: null as number | null, ean: '777' } };
  const list = lines();
  list.ready[2].packs = 2; // read again: the new product, two packs of it
  adopt(list, results);
  expect(results[4].packs).toBe(2);
  expect(resultOf(list.ready[2], results)?.result).toBe('ok');
});

test('R-CART-11: the check moves each line where it belongs', () => {
  const list = lines();
  const state = {
    aside: [9],
    results: {
      1: { result: 'ok', qty: 2, packs: 2 },
      2: { result: 'notFound', qty: 0, packs: 6 },
      8: { result: 'hand', qty: 1, packs: null, ean: '900', name: 'Ail violet' }, // kept by the panel alone
    },
  };
  const { results, extra } = judge(list, state, [
    { ean: '300', name: 'Riz', qty: 1 },
    { ean: '302', name: 'Sel', qty: 1 }, // put there by hand, never tried here
    { ean: '900', name: 'Ail violet', qty: 1 },
    { ean: '400', name: 'Yaourt', qty: 3 },
  ]);
  expect(results[1]).toMatchObject({ result: 'gapOther', qty: 1, wanted: 2 });
  expect(results[2]).toBeUndefined(); // still not found: its own reason stays
  expect(results[4]).toMatchObject({ result: 'already', qty: 1 });
  expect(results[8]).toMatchObject({ result: 'hand', qty: 1 });
  expect(names(extra)).toEqual(['Yaourt']);
  // Added, then taken off the cart.
  const gone = judge(list, state, [{ ean: '900', name: 'Ail violet', qty: 1 }]).results;
  expect(gone[1]).toMatchObject({ result: 'gapAbsent' });
  expect(gone[4]).toBeUndefined(); // never added: still to add
  const places = sort(list, { ...state, results: { ...state.results, ...gone } });
  expect(names(places.settle)).toEqual(['Riz', 'Lait']);
  expect(names(places.add)).toEqual(['Sel']);
});

test('R-CART-13: the estimate counts the packs, and leaves out what has no price', () => {
  expect(estimate(lines().ready)).toEqual({ sum: 4, unknown: 1 });
});

test('R-INV-04: an invoice already in Itadaki is known by the number of its link', () => {
  const have = new Set(['900000011']);
  expect(numberIn('https://store.example.test/services/facture/900000011', have)).toBe('900000011');
  expect(numberIn('https://store.example.test/services/facture/900000012', have)).toBe('');
  expect(numberIn('https://store.example.test/aide/ma-facture', have)).toBe('');
});
