// R-CART-02: brings each product to the number of packs wanted. Never lowers it, so filling twice does not double.
// `shop` drives the page (panel.js), `pause` waits for the user. No browser here: tested alone.

const CHOICES = 3;

const STEP = 250; // ms between two looks at the page
const READY = 1000; // ms for the buttons of a page to answer once they show
const SAVE = 1500; // ms for the store to keep a number changed on its page

async function until(shop, ean, done, ms) {
  let seen = await shop.look(ean);
  for (let waited = 0; !done(seen) && waited < ms; waited += STEP) {
    await shop.sleep(STEP);
    seen = await shop.look(ean);
  }
  return seen;
}

/** R-CART-08: how long a page must stay the same (ms) to be taken as finished without our product or its button. */
const still = (seen) => {
  if (seen.state === 'empty') return 3000; // may still be loading
  if (seen.state === 'here' && !seen.unavailable) return 5000; // the button is expected
  return 1500;
};

/** Opens a page and waits for our product to show, or for the page to stop changing: it is not there. */
async function open(shop, pause, url, ean) {
  for (;;) {
    await shop.go(url);
    let before = '';
    let same = 0;
    const seen = await until(
      shop,
      ean,
      (s) => {
        const now = `${s.state} ${s.count}`;
        same = now === before ? same + STEP : 0;
        before = now;
        return s.state === 'challenge' || (s.state === 'here' && s.qty !== null) || same >= still(s);
      },
      10_000,
    );
    if (seen.state !== 'challenge') return seen;
    await pause('challenge'); // the user answers it, then the page is opened again
  }
}

/** Clicks « + » until the page shows the number wanted, or no longer follows. */
async function raise(shop, ean, seen, packs) {
  while (seen.qty < packs) {
    const before = seen.qty;
    if (!(await shop.click('plus', ean))) return;
    seen = await until(shop, ean, (s) => s.qty > before, 6_000);
    if (!(seen.qty > before)) return;
  }
}

/** The product is on the page `url`, as `seen`: puts it in the cart. */
async function put(ean, wanted, url, seen, shop, pause) {
  const packs = shop.total(ean, wanted);
  const end = (result, qty) => ({ result, qty, packs });
  if (seen.qty === null) return end(seen.unavailable ? 'unavailable' : 'noButton', 0);
  if (seen.qty >= packs) return end('already', seen.qty);
  await shop.sleep(READY);
  if (seen.qty === 0) {
    const added = (s) => s.state === 'here' && s.qty > 0;
    const add = async () => {
      if (!(await shop.click('add', ean))) return shop.look(ean);
      return until(shop, ean, added, 8_000);
    };
    if (!seen.canAdd) return end('unavailable', 0);
    seen = await add();
    if (!added(seen) && seen.dialog) {
      await pause('dialog'); // a store or a slot to choose: the user's decision
      seen = await open(shop, pause, url, ean);
      if (seen.state === 'here' && seen.qty === 0) seen = await add();
    }
    // Not seen in the cart: said, never clicked again, it might be there twice.
    if (!added(seen)) return end('unconfirmed', 0);
  }
  // R-CART-09: the page shows a number before the store keeps it. Read again on a fresh page, raised once more if needed.
  for (let last = false; seen.qty < packs; last = true) {
    await raise(shop, ean, seen, packs);
    await shop.sleep(SAVE);
    await open(shop, pause, url, ean);
    await shop.sleep(READY);
    seen = await until(shop, ean, (s) => s.qty > 0, 5_000);
    if (!(seen.qty > 0)) return end('unconfirmed', 0);
    if (last) break;
  }
  return end(seen.qty < packs ? 'partial' : 'ok', seen.qty);
}

/** R-CART-05: a product found instead of the one wanted: on the page where it was seen, else on its own. */
export async function fillInstead(found, shop, pause) {
  for (const url of [found.page, found.url]) {
    const seen = await open(shop, pause, url, found.ean);
    if (seen.state === 'here')
      return { ...(await put(found.ean, found.packs, url, seen, shop, pause)), instead: found };
  }
  return { result: 'notFound', qty: 0, packs: found.packs };
}

/**
 * R-CART-01: the exact barcode first. R-CHECK-02: else the same product in another size, chosen by Itadaki.
 * R-CART-05: else up to three products for the user to choose from.
 * @returns {{result: string, qty: number, packs: number, instead?: object, choices?: Array}}
 * result: ok | already | partial | unconfirmed | unavailable | noButton | choose | notFound
 */
export async function fillOne(item, shop, pause) {
  // The search first: the buttons of its results are the ones seen to work. Its own page only helps when it is not there.
  for (const url of [shop.search(item.ean), item.url.startsWith(`${shop.origin}/`) && item.url]) {
    if (!url) continue;
    const seen = await open(shop, pause, url, item.ean);
    if (seen.state === 'here' && (seen.qty !== null || seen.unavailable || url !== item.url))
      return put(item.ean, item.packs, url, seen, shop, pause);
  }
  const all = new Map();
  let choices = [];
  for (const words of new Set([`${item.brand} ${item.name}`.trim(), item.lines[0]])) {
    const page = shop.search(words);
    const seen = await open(shop, pause, page, item.ean);
    if (seen.state === 'here') return put(item.ean, item.packs, page, seen, shop, pause);
    for (const x of await shop.list()) if (!all.has(x.ean)) all.set(x.ean, { ...x, page });
    if (!all.size) continue;
    const { auto, choices: close } = await shop.match(item, [...all.values()]);
    if (auto) return fillInstead({ ...all.get(auto.ean), ...auto }, shop, pause);
    choices = close.map((c) => ({ ...all.get(c.ean), ...c }));
    if (choices.length >= CHOICES) break;
  }
  return { result: choices.length ? 'choose' : 'notFound', qty: 0, packs: item.packs, choices };
}
