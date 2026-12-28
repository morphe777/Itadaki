import { expect, test } from '@playwright/test';
// @ts-expect-error plain JavaScript, without types
import { fillOne } from '../../../extension/fill.js';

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
