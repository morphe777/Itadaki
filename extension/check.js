// R-CART-11: the cart of the store against the list of Itadaki. No browser here: tested alone.

const bare = (ean) => String(ean).replace(/^0+/, '');

/**
 * ready, missing: from cartOf (list.js). found: the products read in the cart, { ean, qty, name… }; qty null = present,
 * but its number could not be read.
 * @returns {{absent: Array, other: Array, unread: Array, extra: Array, free: Array, fine: number}}
 * absent: products of the list not in the cart; other: { item, qty }, another number of packs; extra: in the cart, not
 * on the list; free: lines without a product, for the user to attach.
 */
export function compare({ ready, missing }, found) {
  const cart = new Map();
  for (const p of found) {
    if (p.qty === 0) continue; // only advised on the page
    const known = cart.get(bare(p.ean));
    if (!known) cart.set(bare(p.ean), p);
    else if (known.qty === null && p.qty !== null) cart.set(bare(p.ean), p);
  }
  const out = { absent: [], other: [], unread: [], extra: [], free: missing, fine: 0 };
  for (const item of ready) {
    const p = cart.get(bare(item.ean));
    if (!p) out.absent.push(item);
    else if (p.qty === null) out.unread.push(item);
    else if (p.qty !== item.packs) out.other.push({ item, qty: p.qty });
    else out.fine++;
    cart.delete(bare(item.ean));
  }
  out.extra = [...cart.values()];
  return out;
}

/** ok: the cart is the list; more: the same, with other products beside; gaps: something is to be looked at. */
export function verdict({ absent, other, unread, extra, free }) {
  if (absent.length + other.length + unread.length + free.length) return 'gaps';
  return extra.length ? 'more' : 'ok';
}
