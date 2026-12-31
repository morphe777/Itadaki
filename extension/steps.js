// R-CART-12: where each line of the list is: to add, to settle, in the cart, or left aside. No browser here: tested alone.
import { bare, compare } from './check.js';

/**
 * What happened to a line, kept by its id: { result, qty, packs, ean, name, former, choices }.
 * result: those of fill.js, « hand » (put in the cart by the user), or a gap seen by the check: gapAbsent | gapOther |
 * gapUnread. packs: how many were wanted then; null = the ones Itadaki says once it has kept the product chosen.
 * ean, name: the product in the cart when it is not the one of the list; former: the one it replaces.
 */
export const DONE = ['ok', 'already', 'hand'];
export const GAPS = ['gapAbsent', 'gapOther', 'gapUnread'];

/** The result of a line, forgotten once more packs are wanted: there is something to add again. */
export function resultOf(item, results) {
  const found = item.ids.map((id) => results[id]).find(Boolean);
  if (!found) return null;
  return item.packs !== undefined && found.packs !== null && item.packs > found.packs ? null : found;
}

/** add | settle | cart | aside: one and only one for each line. */
export function placeOf(item, { results, aside }) {
  if (item.ids.every((id) => aside.includes(id))) return 'aside';
  const found = resultOf(item, results);
  if (!found) return item.packs === undefined ? 'settle' : 'add'; // a line without a product is to be settled
  return DONE.includes(found.result) ? 'cart' : 'settle';
}

/** @returns {{add: Array, settle: Array, cart: Array, aside: Array}} */
export function sort({ ready, missing }, state) {
  const out = { add: [], settle: [], cart: [], aside: [] };
  for (const item of [...ready, ...missing]) out[placeOf(item, state)].push(item);
  return out;
}

/** The list was read again: a product chosen instead is now the one of its line, with its own number of packs. */
export function adopt({ ready }, results) {
  for (const item of ready)
    for (const id of item.ids) if (results[id]?.packs === null) results[id].packs = item.packs;
}

/**
 * R-CART-11: what the check of the cart changes. found: the products read in the cart.
 * @returns {{results: object, extra: Array}} results: the new ones, by line; extra: in the cart, not on the list.
 */
export function judge({ ready, missing }, state, found) {
  const wanted = new Map(); // by barcode: two lines may have ended up with the same product
  const free = [];
  const left = new Set();
  for (const item of [...ready, ...missing]) {
    const was = resultOf(item, state.results);
    const ean = was?.ean || item.ean;
    if (placeOf(item, state) === 'aside') {
      if (ean) left.add(bare(ean));
      continue;
    }
    if (!ean) {
      free.push(item);
      continue;
    }
    const own = !was?.ean || bare(was.ean) === bare(item.ean ?? '');
    const packs = own ? item.packs : (was.qty ?? 1);
    const entry = wanted.get(bare(ean)) ?? { ean, packs: 0, items: [] };
    entry.packs += packs;
    entry.items.push({ item, was, packs: item.packs ?? null });
    wanted.set(bare(ean), entry);
  }
  const gaps = compare({ ready: [...wanted.values()], missing: free }, found);
  const results = {};
  const say = (entry, make) => {
    for (const { item, was, packs } of entry.items) {
      const next = make(was, packs);
      if (next) for (const id of item.ids) results[id] = next;
    }
  };
  const seen = new Set([...gaps.absent, ...gaps.unread, ...gaps.other.map((x) => x.item)]);
  const qty = new Map(found.map((p) => [bare(p.ean), p.qty]));
  for (const entry of wanted.values()) {
    if (seen.has(entry)) continue;
    const n = qty.get(bare(entry.ean));
    say(entry, (was, packs) =>
      was && DONE.includes(was.result) ? { ...was, qty: n } : { ...was, result: 'already', qty: n, packs },
    );
  }
  // Never put in the cart: still to add, or already to settle with its own reason.
  for (const entry of gaps.absent)
    say(
      entry,
      (was) => was && [...DONE, ...GAPS].includes(was.result) && { ...was, result: 'gapAbsent', qty: 0 },
    );
  for (const { item: entry, qty: n } of gaps.other)
    say(entry, (was, packs) => ({ ...was, result: 'gapOther', qty: n, packs, wanted: entry.packs }));
  for (const entry of gaps.unread) say(entry, (was, packs) => ({ ...was, result: 'gapUnread', packs }));
  return { results, extra: gaps.extra.filter((p) => !left.has(bare(p.ean))) };
}

/** What is ticked costs about this much; unknown: products whose price is not known, not counted. */
export function estimate(items) {
  const priced = items.filter((x) => x.price);
  return { sum: priced.reduce((a, x) => a + x.price * x.packs, 0), unknown: items.length - priced.length };
}

/** The items of each aisle, in the order of Itadaki. */
export const byAisle = (items, aisles) =>
  aisles
    .map((name) => ({ name, items: items.filter((x) => x.aisle === name) }))
    .filter((x) => x.items.length);

/** R-INV-04: a link that holds the number of an invoice already in Itadaki. */
export const numberIn = (url, numbers) =>
  (new URL(url).pathname.match(/\d{6,}/g) ?? []).find((n) => numbers.has(n)) ?? '';
