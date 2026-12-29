import { expect, test } from '@playwright/test';
// @ts-expect-error plain JavaScript, without types
import { compare, verdict } from '../../../extension/check.js';
// @ts-expect-error plain JavaScript, without types
import { fillOne } from '../../../extension/fill.js';
// @ts-expect-error plain JavaScript, without types
import { cartOf } from '../../../extension/list.js';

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
  expect(verdict(gaps)).toBe('gaps');
  const right = { ready: list.ready.slice(0, 1), missing: [] };
  expect(verdict(compare(right, found.slice(0, 1)))).toBe('ok');
  expect(verdict(compare(right, found.slice(0, 2)))).toBe('more');
  expect(verdict(compare(right, []))).toBe('gaps');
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
