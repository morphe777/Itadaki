// The API of Itadaki. A read token is enough, except to keep a choice (R-CART-06).
import { cartOf, storesOf } from './list.js';

export class ApiError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

/** Changes as soon as a line, a product or a number of packs does. */
const mark = (weekId, shopping) => JSON.stringify([weekId, shopping]);

export function client({ server, token }) {
  const call = async (path, body) => {
    const r = await fetch(`${server}/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!r.ok) throw new ApiError(r.status);
    return r.json();
  };
  /** R-INV-02: `pdf` is a Blob. */
  const send = async (path, pdf) => {
    const r = await fetch(`${server}/api${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/pdf' },
      body: pdf,
      credentials: 'omit',
    });
    if (!r.ok) throw new ApiError(r.status);
    return r.json();
  };
  const get = (path) => call(path);
  const lines = (cart, item) => ({
    store_id: cart.store.id,
    product_id: item.productId ?? null,
    item_ids: item.ids,
  });
  return {
    currentWeek: async () => (await get('/weeks/current')).start_date,
    /** null: this week was never opened in Itadaki. */
    async cart(start, chosen) {
      const week = await get(`/weeks/by-date/${start}`);
      if (!week) return null;
      const [shopping, products, config] = await Promise.all([
        get(`/weeks/${week.id}/shopping`),
        get('/products'),
        get('/config'),
      ]);
      const { stores, store } = storesOf(config, chosen);
      return {
        start: week.start_date,
        weekId: week.id,
        stores,
        store,
        seen: mark(week.id, shopping),
        ...cartOf(shopping, products, store?.id),
      };
    },
    /** R-CART-05: which of the products found to take instead of the one wanted. */
    match: (cart, item, found) =>
      call(`/weeks/${cart.weekId}/shopping/match`, { ...lines(cart, item), found }),
    /** R-CART-06: taken again the next weeks. */
    keep: (cart, item, found) =>
      call(`/weeks/${cart.weekId}/shopping/choice`, { ...lines(cart, item), found }),
    /** @returns {{known: boolean}} known: it was there already. */
    invoice: (cart, pdf) => send(`/invoices?store=${encodeURIComponent(cart.store.id)}`, pdf),
    /** R-CART-04: what the list looks like now, to compare with `seen` of the cart shown. */
    async look(start) {
      const week = await get(`/weeks/by-date/${start}`);
      return week ? mark(week.id, await get(`/weeks/${week.id}/shopping`)) : '';
    },
  };
}
