// What to put in the cart, from the shopping list of Itadaki. No browser, no network here: tested alone.

import { shopOf } from './stores.js';

/** The stores of Itadaki, and the one shown: the last chosen, else the first one whose cart can be filled. */
export function storesOf(config, chosen) {
  const stores = config.stores.filter((s) => s.enabled);
  return { stores, store: stores.find((s) => s.id === chosen) ?? stores.find(shopOf) ?? stores[0] ?? null };
}

/**
 * One entry per product. Two lines of the list with the same product are bought together.
 * The product of a line: the preferred one among those already sold by the store, else the preferred one.
 * ids: the lines of the list. lines: their names, the plainest words to look for the product. needs: the same with how
 * much is wanted. price: one pack, null = not known.
 * @returns {{ready: Array, missing: Array, aisles: string[]}} missing: lines without a product, for the user to handle.
 * aisles: in the order of Itadaki, '' (to sort) last.
 */
export function cartOf(shopping, products, storeId) {
  const known = new Map(products.map((p) => [p.id, p]));
  const ready = new Map();
  const missing = [];
  const need = ({ name, quantity, unit }) => ({ name, quantity, unit });
  for (const item of shopping.items) {
    const line = shopping.products.lines[item.id];
    if (line?.ignored) continue;
    const choices = (line?.choices ?? []).filter((c) => known.get(c.product_id)?.ean);
    const sold = (c) => known.get(c.product_id).offers.some((o) => o.store_id === storeId);
    // R-LAST-07: a product that counts alone is never replaced without asking.
    const choice = choices[0]?.alone ? choices[0] : (choices.find(sold) ?? choices[0]);
    if (!choice) {
      missing.push({ ids: [item.id], lines: [item.name], needs: [need(item)], aisle: item.category ?? '' });
      continue;
    }
    const p = known.get(choice.product_id);
    const entry = ready.get(p.id);
    if (entry) {
      entry.packs += choice.packs;
      entry.sure &&= choice.sure;
      entry.ids.push(item.id);
      entry.lines.push(item.name);
      entry.needs.push(need(item));
    } else {
      const offer = p.offers.find((o) => o.store_id === storeId);
      ready.set(p.id, {
        ids: [item.id],
        productId: p.id,
        ean: p.ean,
        name: p.name,
        brand: p.brand,
        url: offer?.url ?? '',
        price: offer?.price ?? null,
        packs: choice.packs,
        sure: choice.sure,
        lines: [item.name],
        needs: [need(item)],
        aisle: item.category ?? '',
      });
    }
  }
  const sorted = shopping.categories ?? [];
  const others = shopping.items.map((i) => i.category).filter(Boolean);
  const aisles = [...new Set([...sorted, ...others.sort()]), ''];
  return { ready: [...ready.values()], missing, aisles };
}
