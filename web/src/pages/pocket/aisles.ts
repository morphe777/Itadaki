import type { ShoppingItem, ShoppingList } from '../../lib/api';

export interface Aisle {
  /** '' = none known. */
  name: string;
  /** What is still at home, or never bought here: not to be bought, shown last. */
  home: boolean;
  items: ShoppingItem[];
}

type Listed = Pick<ShoppingList, 'items' | 'categories'> & {
  products: { lines: Record<string, { ignored: boolean } | undefined> };
};

/** R-SHOP-08: the list in the order of the shop: the aisles of Administration, then the others, then no aisle.
 * onlyLeft: without what is bought. left and total: what is to be bought, and all of it. */
export function byAisle(list: Listed, onlyLeft = false): { aisles: Aisle[]; left: number; total: number } {
  const athome = (i: ShoppingItem) => !!list.products.lines[i.id]?.ignored;
  const toBuy = list.items.filter((i) => !athome(i));
  const shown = onlyLeft ? toBuy.filter((i) => !i.bought) : toBuy;
  const others = [...new Set(shown.map((i) => i.category))]
    .filter((c) => c && !list.categories.includes(c))
    .sort((a, b) => a.localeCompare(b));
  const byName = (a: ShoppingItem, b: ShoppingItem) => a.name.localeCompare(b.name);
  const aisles = [...list.categories, ...others, '']
    .map((name) => ({ name, home: false, items: shown.filter((i) => i.category === name).sort(byName) }))
    .filter((a) => a.items.length > 0);
  const home = list.items.filter(athome).sort(byName);
  if (!onlyLeft && home.length) aisles.push({ name: 'home', home: true, items: home });
  return { aisles, left: toBuy.filter((i) => !i.bought).length, total: toBuy.length };
}
