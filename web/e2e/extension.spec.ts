import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { type BrowserContext, chromium, expect, type Page, test } from '@playwright/test';
import { login } from './helpers';

// The extension in a real Chromium, the real server of Itadaki, and a made-up store at the address of Carrefour.
const SOURCE = new URL('../../extension', import.meta.url).pathname;
const INVOICE = new URL('./fixtures/invoice.pdf', import.meta.url).pathname;
const INVOICE_3 = new URL('./fixtures/invoice-3.pdf', import.meta.url).pathname;
const WRONG = new URL('./fixtures/invoice-wrong.pdf', import.meta.url).pathname; // its lines do not add up
const INVOICE_2 = new URL('./fixtures/invoice-2.pdf', import.meta.url).pathname;
const RICE = { ean: '2000000000039', name: 'Riz test' };
const BISCUITS = { ean: '2000000000015', name: 'Biscuits test' };
const ONION = { ean: '2000000000046', name: 'Oignon Jaune vrac' };
const OTHER = { ean: '2000000000992', name: 'Riz autre marque' };
// Not sold as they are in Itadaki: the store has another pack of the first, and only cousins of the second.
const NUGGETS = { ean: '2000000000503', name: 'Nuggets dorés' };
const BIG_NUGGETS = {
  ean: '2000000000510',
  name: 'Nuggets dorés DODU',
  brand: 'DODU',
  size: '400g',
  price: '4,39€',
};
const COCO = { ean: '2000000000602', name: 'Coco lait' };
const COUSINS: Sold[] = [
  { ean: '2000000000619', name: 'Coco à boire', brand: 'A', size: '1L', price: '1,99€' },
  { ean: '2000000000626', name: 'Coco lait vrac', brand: 'B', size: '25cl', seller: true },
  { ean: '2000000000633', name: 'Coco lait léger', brand: 'C', size: '20cl', price: '1,20€' },
  { ean: '2000000000640', name: 'Coco lait entier', brand: 'D', size: '40cl', price: '2,10€', bought: true },
  { ean: '2000000000657', name: 'Coco lait bio', brand: 'E', size: '40cl', price: '2,90€' },
];

const SPONGE = { ean: '2000000000701', name: 'Éponge verte' };
const SOLD: Sold[] = [RICE, BISCUITS, OTHER, BIG_NUGGETS, SPONGE];

interface Sold {
  ean: string;
  name: string;
  brand?: string;
  size?: string;
  price?: string;
  bought?: boolean;
  seller?: boolean; // sold by someone else
}

/** What the store does: its cart, and its bad days. */
interface Shop {
  cart: Record<string, number>;
  asked: string[];
  challenge: number; // pages that ask for a proof of being human
  noEanSearch: boolean;
  dialog: boolean; // the first « Add » asks for a store
  icons: boolean; // the counter has pictures instead of words
  late: number; // ms before a number raised is sent: lost when the page is left before
  sold: Sold[];
  unreadable: boolean; // a cart whose page is not understood
  invoices: 'list' | 'order' | 'none' | 'numbers' | 'wrong';
}

/** The page of the cart: what it holds, then a product advised. */
const cartPage = (shop: Shop) => {
  if (shop.unreadable) return '<title>Panier</title><main><p>Camille Exemple, 12 rue X</p></main>';
  const all = [...SOLD, ...COUSINS];
  const held = Object.entries(shop.cart).filter(([, n]) => n > 0);
  if (!held.length) return '<title>Panier</title><main>Votre panier est vide</main>';
  const card = (ean: string, box: string) =>
    `<li><a href="/p/un-produit-${ean}"><h3>${all.find((p) => p.ean === ean)?.name}</h3></a><div>${box}</div></li>`;
  return `<!doctype html><title>Panier</title><main><ul>${held
    .map(([ean, n]) => card(ean, `<button>-</button><span>${n}</span><button>+</button>`))
    .join('')}</ul><section>${card(OTHER.ean, '<button>Acheter</button>')}</section></main>`;
};

const ORDERS = '/mon-compte/mes-achats';
/** The orders of the customer, drawn late: a page of help that speaks of invoices, an order, the page that makes its
 * invoice, and the links that must never be opened: they order again. */
const ordersPage = (shop: Shop, path: string) => {
  const help = '<a href="/aide/ma-facture">Où trouver ma facture ?</a>';
  const again = `<a href="${ORDERS}/en-ligne/commander/123456">Commander à nouveau</a>
    <a href="${ORDERS}/en-ligne/complement/123456">Compléter</a>`;
  const order = `<a href="${ORDERS}/en-ligne/123456">Commande 123456 de Camille</a>`;
  const invoice = '<a href="/documents/123456">Télécharger la facture</a>';
  const bill = (n: string) => `<a href="/documents/${n}">Télécharger la facture</a>`;
  const inside =
    path === ORDERS
      ? again +
        {
          list: invoice,
          order,
          none: '',
          // One Itadaki has, a new one, one it refuses.
          numbers: ['900000001', '900000012', '900000099'].map(bill).join(''),
          wrong: bill('900000099'),
        }[shop.invoices]
      : path === `${ORDERS}/en-ligne/123456`
        ? `${again}<a href="/services/facture/123456">Ma facture</a>`
        : path === '/services/facture/123456'
          ? invoice
          : null;
  if (inside === null) return '<title>Page introuvable</title><main></main>';
  return `<!doctype html><title>Mes achats</title><main>${help}<p>Camille Exemple</p><div id="late"></div></main>
    <script>setTimeout(() => { document.querySelector('#late').innerHTML = ${JSON.stringify(inside)}; }, 2500)</script>`;
};

const shopPage = (shop: Shop, words: string) => {
  const byEan = shop.sold.filter((p) => p.ean === words);
  const byName = shop.sold.filter((p) => words.toLowerCase().includes(p.name.split(' ')[0].toLowerCase()));
  const found: Sold[] =
    byEan.length && !shop.noEanSearch ? byEan : byName.length ? [OTHER, ...byName] : [OTHER];
  const cards = found.map(
    (p) =>
      `<article data-ean="${p.ean}">${p.bought ? '<i class="is-already-purchased-tag"></i>' : ''}
      <img src="https://www.carrefour.fr/badge-club.png" width="60" height="20" alt="Club">
      <a href="/p/un-produit-${p.ean}?s=1"><img src="https://www.carrefour.fr/photo-${p.ean}.png" width="160" height="160" alt=""><div data-testid="product-card-title-container"><span>${p.brand ?? ''}</span><h3>${p.name}</h3></div></a>
      <div data-testid="product-price__amount--main">${p.price ?? ''}</div>${p.seller ? '<a href="/v/2338">Vendu par un autre</a>' : ''}
      <div data-testid="product-card-details-section"><div aria-label="${p.size ?? ''}"><span>${p.size ?? ''}</span></div></div><button aria-label="Ajouter aux favoris">♡</button><div class="buy"></div></article>`,
  );
  return `<!doctype html><title>Recherche</title><header><button>Ajouter une adresse</button> Camille Exemple</header>
  <main>${cards.join('')}</main><script>
  const cart = ${JSON.stringify(shop.cart)}; let dialog = ${shop.dialog};
  const save = (ean, n) => { cart[ean] = n; setTimeout(() => fetch('/fake-cart', { method: 'POST', body: JSON.stringify({ ean, n }) }), n > 1 ? ${shop.late} : 0); setTimeout(draw, 300); };
  function draw() {
    for (const a of document.querySelectorAll('article')) {
      const ean = a.dataset.ean, n = cart[ean] ?? 0, box = a.querySelector('.buy');
      const [less, more] = ${shop.icons} ? ['<button><svg width="9" height="9"></svg></button>', '<button><svg width="9" height="9"></svg></button>'] : ['<button aria-label="Diminuer la quantité">-</button>', '<button aria-label="Ajouter un exemplaire">+</button>'];
      box.innerHTML = n ? less + '<div><span>' + n + '</span></div>' + more : '<button><span>+</span> Acheter</button>';
      const b = box.querySelectorAll('button');
      if (n) { b[0].onclick = () => save(ean, n - 1); b[1].onclick = () => save(ean, n + 1); }
      else b[0].onclick = () => {
        if (!dialog) return save(ean, 1);
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog">Quel magasin ?<button>Celui-ci</button></div>');
      };
    }
  }
  setTimeout(draw, 200);
  </script>`;
};

/** The extension in a browser of its own. version: to load it as if it were an older one. */
async function launch(baseURL: string | undefined, version?: string) {
  // The address of Itadaki is allowed in the manifest: nobody can answer the question of the browser here.
  const dir = mkdtempSync(join(tmpdir(), 'itadaki-extension-'));
  cpSync(SOURCE, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  manifest.host_permissions.push('http://127.0.0.1/*');
  if (version) manifest.version = version;
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    baseURL,
    env: { ...process.env, LANGUAGE: 'fr' }, // the language of the panel is the one of the browser
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  return { context, dir };
}

let context: BrowserContext;
let panel: Page;
let shop: Shop;
let token = '';
let addLine: (name: string) => Promise<unknown>;

const page = () => panel.locator('#page');
const line = (name: string) => page().locator('li').filter({ hasText: name });
const message = () => panel.locator('#message');
const foot = () => panel.locator('#foot');
const tab = (name: string) => panel.locator('#steps button').filter({ hasText: name });
const step = (name: string) => tab(name).click();
const counts = async () => (await panel.locator('#steps button span').allTextContents()).map(Number);
const header = (name: string) => panel.locator('header').getByRole('button', { name }).click();
/** « 2 produits ajoutés au panier » */
const done = (text: string | RegExp) => expect(message()).toContainText(text, { timeout: 60_000 });
const only = async (...names: string[]) => {
  await step('À ajouter');
  await page().getByRole('checkbox').first().uncheck();
  for (const n of names) await line(n).getByRole('checkbox').check();
};
const shot = async (name: string, width = 400, height = 820) => {
  if (!process.env.SHOTS) return;
  await panel.setViewportSize({ width, height });
  await panel.screenshot({ path: `${process.env.SHOTS}/ext-${name}.png`, animations: 'disabled' });
};
/** As when Chrome has just started: nothing done yet. */
const fresh = async () => {
  await panel.evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        storage: Record<'session' | 'local', { clear(): Promise<void>; remove(k: string[]): Promise<void> }>;
      };
    };
    await chrome.storage.session.clear();
    await chrome.storage.local.remove(['incidents', 'last']);
  });
  await panel.reload();
  await expect(line('Riz test')).toBeVisible();
};
const diagnostic = async () => {
  await header('Réglages');
  const box = panel.locator('#diagnostic');
  if (!(await box.evaluate((d: HTMLDetailsElement) => d.open))) await box.locator('summary').click();
  return panel.evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: { storage: { local: { get(k: string): Promise<{ incidents?: unknown[] }> } } };
    };
    return JSON.stringify((await chrome.storage.local.get('incidents')).incidents ?? []);
  });
};

test.beforeAll(async ({ baseURL }) => {
  ({ context } = await launch(baseURL));
  await context.route('https://www.carrefour.fr/**', async (r) => {
    const url = new URL(r.request().url());
    if (url.pathname === '/fake-cart') {
      const { ean, n } = r.request().postDataJSON();
      shop.cart[ean] = n;
      return r.fulfill({ json: {} });
    }
    const html = (body: string) => r.fulfill({ contentType: 'text/html; charset=utf-8', body });
    if (url.pathname === '/cart/driveclcv') return html(cartPage(shop));
    if (/^\/(mon-compte|services)\//.test(url.pathname)) {
      shop.asked.push(url.pathname);
      return html(ordersPage(shop, url.pathname));
    }
    const bill = { '123456': INVOICE_2, '900000012': INVOICE_3, '900000099': WRONG }[
      url.pathname.match(/^\/documents\/(\d+)$/)?.[1] ?? ''
    ];
    if (bill) {
      shop.asked.push(url.pathname);
      return r.fulfill({ contentType: 'application/pdf', body: readFileSync(bill) });
    }
    if (url.pathname.endsWith('.png'))
      return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    if (url.pathname !== '/s')
      return r.fulfill({ contentType: 'text/html', body: '<title>Accueil</title><main></main>' });
    shop.asked.push(url.searchParams.get('q') ?? '');
    if (shop.challenge > 0) {
      shop.challenge--;
      return r.fulfill({
        status: 403,
        contentType: 'text/html',
        body: '<title>Un instant…</title><main></main>',
      });
    }
    return r.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: shopPage(shop, url.searchParams.get('q') ?? ''),
    });
  });
  const app = await context.newPage();
  await login(app);
  await app.waitForLoadState('networkidle'); // the first page opens the week: an import meanwhile finds the base locked
  const send = async (method: 'post' | 'put', path: string, data: unknown) => {
    const r = await app.request[method](`/api${path}`, { data });
    expect(r.ok(), `${path}: ${r.status()}`).toBe(true);
    return r.json();
  };
  await app.request.post('/api/invoices?store=carrefour', { data: readFileSync(INVOICE) });
  const products: { id: number; ean: string }[] = await (await app.request.get('/api/products')).json();
  const id = (p: { ean: string }) => products.find((x) => x.ean === p.ean)?.id;
  const { start_date } = await (await app.request.get('/api/weeks/current')).json();
  const week = await send('post', `/weeks/by-date/${start_date}`, {});
  await send('put', '/ingredients', { name: 'Riz panier', product_ids: [id(RICE)] });
  await send('put', '/ingredients', { name: 'Riz bis panier', product_ids: [id(RICE)] });
  await send('put', '/ingredients', { name: 'Biscuit panier', product_ids: [id(BISCUITS)] });
  await send('put', '/ingredients', { name: 'Oignon panier', product_ids: [id(ONION)] });
  const add = async (p: { ean: string; name: string }, amount: number, unit: string) => {
    const made = await send('post', '/products', { ...p, brand: 'Dodu', amount, amount_unit: unit });
    await send('put', '/ingredients', { name: `${p.name.split(' ')[0]} panier`, product_ids: [made.id] });
  };
  await add(NUGGETS, 200, 'g');
  await add(COCO, 40, 'cl');
  for (const [name, quantity, unit] of [
    ['Nuggets panier', 400, 'g'],
    ['Coco panier', 80, 'cl'],
  ])
    await send('post', `/weeks/${week.id}/shopping/items`, { name, quantity, unit });
  addLine = (name) => send('post', `/weeks/${week.id}/shopping/items`, { name });
  for (const name of ['Riz panier', 'Riz bis panier', 'Biscuit panier', 'Oignon panier', 'Sel sans produit'])
    await addLine(name);
  ({ token } = await send('post', '/tokens', { name: 'extension', scope: 'write' }));

  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  panel = await context.newPage();
  await panel.goto(`chrome-extension://${new URL(worker.url()).host}/panel.html`);
  await panel.getByLabel("Adresse d'Itadaki").fill(`${baseURL}/semaine`);
  await panel.getByLabel("Jeton d'accès").fill(token);
  await panel.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(line('Riz test')).toBeVisible();
});

test.afterAll(() => context?.close());

test.beforeEach(async () => {
  shop = {
    cart: {},
    asked: [],
    challenge: 0,
    noEanSearch: false,
    dialog: false,
    icons: false,
    late: 0,
    sold: [RICE, BISCUITS],
    unreadable: false,
    invoices: 'list',
  };
  await panel.bringToFront();
  await fresh();
});

const fill = async () => {
  await foot()
    .getByRole('button', { name: /Remplir le panier/ })
    .click();
};
const check = () => foot().getByRole('button', { name: 'Vérifier le panier' }).click();

test('R-CART-12: all is ticked at first, one click fills; the exact product, the right number of packs', async () => {
  await expect(panel.locator('#week')).toHaveText(/^Semaine du \d+ [a-zéû.]+$/);
  await expect(line('Riz test')).toContainText('× 2'); // two lines of the list, one product
  await expect(page().getByRole('checkbox', { checked: false })).toHaveCount(0);
  await expect(foot()).toContainText('choisir le Drive');
  const [add, settle, cart] = await counts();
  expect(settle).toBeGreaterThan(0); // the line without a product
  expect(cart).toBe(0);
  await shot('depart');
  await foot()
    .getByRole('button', { name: `Remplir le panier (${add})` })
    .click();
  await expect(foot()).toContainText(`sur ${add}`);
  await expect(foot().getByRole('button', { name: 'Arrêter' })).toBeVisible();
  await shot('remplissage');
  await done(/2 produits ajoutés au panier/);
  expect(shop.cart).toEqual({ [RICE.ean]: 2, [BISCUITS.ean]: 1 }); // R-CART-01, R-CART-02
  // What is left to do comes first; each line is at one place only.
  await expect(tab('À régler')).toHaveAttribute('aria-pressed', 'true');
  const after = await counts();
  expect(after[0]).toBe(0);
  expect(after[2]).toBe(2);
  expect(after[0] + after[1] + after[2]).toBe(add + settle);
  await expect(foot()).toContainText(`Encore ${after[1]} à régler`);
  await shot('regler');
  // R-CART-14: closed and opened again, all is as it was.
  await panel.reload();
  await expect(tab('À régler')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(counts).toEqual(after);
  await step('Au panier');
  await expect(line('Riz test')).toContainText('× 2');
  await expect(foot().getByRole('button', { name: 'Vérifier le panier' })).toBeVisible();
});

test('R-CART-02: filling again does not double', async () => {
  await only('Riz test');
  await fill();
  await done('1 produit ajouté au panier');
  expect(shop.cart).toEqual({ [RICE.ean]: 2 });
  await fresh();
  await only('Riz test');
  await fill();
  await done('1 produit ajouté au panier');
  expect(shop.cart).toEqual({ [RICE.ean]: 2 });
});

test('R-CART-09: a store slow to keep the second pack still gets it', async () => {
  shop.late = 1_300;
  await only('Riz test', 'Biscuits test');
  await fill();
  await done('2 produits ajoutés');
  expect(shop.cart).toEqual({ [RICE.ean]: 2, [BISCUITS.ean]: 1 });
});

test('R-CART-01: the store ignores barcodes: found by its name, never the product beside it', async () => {
  shop.noEanSearch = true;
  await only('Riz test');
  await fill();
  await done('1 produit ajouté');
  expect(shop.cart).toEqual({ [RICE.ean]: 2 });
});

test('R-CART-01, R-EXT-06: a product not sold is said, nothing in its place; the diagnostic is in the settings', async () => {
  await only('Oignon Jaune vrac');
  await fill();
  await done('Aucun produit ajouté'); // nothing came of it: red
  await expect(message()).toHaveAttribute('role', 'alert');
  await expect(line('Oignon Jaune vrac')).toContainText('Introuvable dans ce magasin');
  await expect(line('Oignon Jaune vrac').getByRole('button', { name: /^Prendre/ })).toHaveCount(0);
  expect(shop.cart).toEqual({});
  await expect(panel.getByText('Copier pour Claude')).toHaveCount(0);
  await message().getByRole('button', { name: 'Voir le diagnostic' }).click();
  await expect(page().locator('.incidents')).toContainText('Oignon Jaune vrac');
  await shot('diagnostic');
  const report = await diagnostic();
  expect(report).toContain('un-produit-');
  expect(report).not.toContain('Camille'); // the header holds the name of the customer
  await page().getByRole('button', { name: 'Copier pour Claude' }).click();
  await done('Diagnostic copié');
  await page().getByRole('button', { name: 'Effacer' }).click();
  expect(await diagnostic()).toBe('[]');
  // Left aside, for this week only: neither to settle nor on the list of Itadaki.
  await header('Panier');
  const before = await counts();
  await line('Oignon Jaune vrac')
    .getByRole('button', { name: /^Ignorer/ })
    .click();
  await expect.poll(counts).toEqual([before[0], before[1] - 1, before[2]]);
  await page().getByRole('button', { name: '1 ignoré, tout remettre' }).click();
  await expect.poll(counts).toEqual(before);
});

test('R-CHECK-02, R-CART-06: another size of the same product is taken, and kept in Itadaki', async () => {
  shop.sold = [BIG_NUGGETS];
  await expect(line('Nuggets')).toContainText('× 2'); // 2 × 200 g wanted
  await only('Nuggets');
  await fill();
  await done('1 produit ajouté');
  expect(shop.cart).toEqual({ [BIG_NUGGETS.ean]: 1 }); // 400 g
  await step('Au panier');
  await expect(line('Nuggets dorés DODU, 400g')).toContainText('À la place de Nuggets dorés');
  // The list of Itadaki now holds it: read again by itself, it stays in the cart.
  await panel.bringToFront();
  await panel.waitForTimeout(6_000);
  await expect(line('Nuggets')).toContainText('× 1');
  await fresh(); // found at once by its barcode
  shop.asked = [];
  await only('Nuggets');
  await fill();
  await done('1 produit ajouté');
  expect(shop.cart).toEqual({ [BIG_NUGGETS.ean]: 1 });
  expect(shop.asked).toEqual([BIG_NUGGETS.ean]);
});

test('R-CART-05: three products to choose from, the ones bought before first; the choice is kept', async () => {
  shop.sold = COUSINS;
  await only('Coco lait');
  await fill();
  await done('1 produit à choisir');
  expect(shop.cart).toEqual({}); // nothing without the user
  const card = page().locator('.choose');
  await expect(card).toContainText('Coco panier, 80 cl');
  await expect(card).toContainText("« Coco lait Dodu » n'est pas vendu ici");
  const picks = card.locator('.pick');
  await expect(picks).toHaveCount(3);
  await expect(card.getByRole('link', { name: 'Coco lait entier' })).toHaveAttribute(
    'href',
    `https://www.carrefour.fr/p/un-produit-${COUSINS[3].ean}`,
  );
  await expect(picks.first()).toContainText(/2 × 40cl · 4,20\s€ · déjà acheté/); // the price of what is needed
  await expect(picks.filter({ hasText: 'vrac' })).toHaveCount(0); // sold by someone else
  // Bug: the badge of the card (« Club ») was taken for the picture of the product.
  await expect(picks.first().locator('img')).toHaveAttribute('src', new RegExp(`photo-${COUSINS[3].ean}`));
  await shot('choisir');
  await picks
    .first()
    .getByRole('button', { name: /^Prendre/ })
    .click();
  await done('1 produit ajouté');
  expect(shop.cart).toEqual({ [COUSINS[3].ean]: 2 });
  await expect(card).toHaveCount(0);
  await step('Au panier');
  await expect(line('Coco lait entier')).toContainText('À la place de Coco lait');
});

/** The tab of the store, where the user works by hand. */
const storePage = () => {
  const found = context.pages().find((p) => p.url().startsWith('https://www.carrefour.fr/'));
  if (!found) throw new Error('no tab of the store');
  return found;
};

test('R-CART-07, R-CART-10: a line without a product is looked for by hand; what is put in the cart is for it', async () => {
  shop.sold = [SPONGE];
  shop.cart = { [OTHER.ean]: 1 }; // there before: a page that shows it is not a choice
  await addLine('éponge à la main');
  await step('À régler');
  const sponge = line('éponge à la main');
  await expect(sponge).toBeVisible({ timeout: 15_000 }); // R-CART-04: by itself
  const before = await counts();
  await sponge.getByRole('button', { name: /^Chercher/ }).click();
  await expect.poll(() => shop.asked).toEqual(['éponge à la main']);
  await panel.bringToFront();
  await expect(sponge).toContainText('Mettre le bon produit au panier dans la page Carrefour');
  await shot('recherche');
  // One search at a time; × gives it up.
  await line('Sel sans produit')
    .getByRole('button', { name: /^Chercher/ })
    .click();
  await panel.bringToFront();
  await expect(sponge).not.toContainText('Mettre le bon produit');
  await line('Sel sans produit').getByRole('button', { name: 'Annuler la recherche' }).click();
  await expect(line('Sel sans produit').getByRole('button', { name: /^Chercher/ })).toBeVisible();
  await sponge.getByRole('button', { name: /^Chercher/ }).click();
  const card = storePage().locator('article').filter({ hasText: SPONGE.name });
  await expect(card.getByRole('button', { name: 'Acheter' })).toBeVisible();
  await panel.waitForTimeout(1_500); // the panel looks at the page once
  await card.getByRole('button', { name: 'Acheter' }).click();
  await panel.bringToFront();
  await expect.poll(counts, { timeout: 15_000 }).toEqual([before[0], before[1] - 1, before[2] + 1]);
  await step('Au panier');
  await expect(line(SPONGE.name)).toContainText('Choisi à la main pour éponge à la main');
  // Itadaki has kept it: the line has a product from now on, and stays in the cart.
  await panel.waitForTimeout(6_000);
  expect(await counts()).toEqual([before[0], before[1] - 1, before[2] + 1]);
  await fresh();
  await expect(line(SPONGE.name)).toBeVisible(); // to add, by itself, the next time
});

test('R-CART-11: the cart is checked against the list, line by line', async () => {
  shop.sold = [RICE, BISCUITS];
  await only('Riz test', 'Biscuits test');
  await fill();
  await done('2 produits ajoutés');
  shop.cart = { [RICE.ean]: 1, [BISCUITS.ean]: 1, [COUSINS[4].ean]: 3 };
  await check();
  const verdict = page().locator('.done');
  await expect(verdict).toContainText('1 produit au panier', { timeout: 20_000 });
  await expect(verdict).toContainText('à régler');
  await expect(line('Coco lait bio')).toContainText('Pas sur la liste, × 3');
  await expect(line(OTHER.name)).toHaveCount(0); // only advised by the store
  await shot('verifie');
  await step('À régler');
  await expect(line('Riz test')).toContainText('1 dans le panier, voulu : 2');
  // Tried again: only what is missing is added.
  await line('Riz test')
    .getByRole('button', { name: /^Réessayer/ })
    .click();
  await done('1 produit ajouté');
  expect(shop.cart[RICE.ean]).toBe(2);
  // The user says which line the other product is for: said to Itadaki, for the next times too.
  await step('Au panier');
  await line('Coco lait bio').getByRole('combobox').selectOption({ label: 'Sel sans produit' });
  await expect(line('Coco lait bio')).toContainText('Choisi à la main pour sel sans produit');
  await expect(line('Coco lait bio')).toContainText('× 3');

  shop.unreadable = true;
  await expect(foot().getByRole('button', { name: 'Vérifier le panier' })).toBeEnabled();
  await check();
  await done('Panier illisible'); // never « all right » nor « missing » by mistake
  await expect(page().locator('.done')).toHaveCount(0);
  expect(await diagnostic()).not.toMatch(/Camille|12 rue/);
});

test('R-CART-11: the whole list in the cart: what is left is to pay', async () => {
  // Everything else is left aside: the two products make the list.
  await only('Riz test', 'Biscuits test');
  await fill();
  await done('2 produits ajoutés');
  await step('À régler');
  for (;;) {
    const aside = page().getByRole('button', { name: /^Ignorer/ });
    if (!(await aside.count())) break;
    await aside.first().click();
  }
  await step('À ajouter');
  const left = (await counts())[0];
  for (let n = 0; n < left; n++) shop.cart[`${n}`] ??= 0;
  await check();
  await expect(foot().getByRole('button', { name: 'Vérifier de nouveau' })).toBeVisible({ timeout: 20_000 });
  await expect(foot()).toContainText('Le paiement se fait toujours à la main');
  await foot().getByRole('button', { name: 'Ouvrir le panier pour payer' }).click();
  await expect.poll(() => storePage().url()).toContain('/cart/driveclcv');
});

test('R-EXT-05: the tab of the store closed: a red message, and « Try again » goes on without doubling', async () => {
  shop.challenge = 0;
  await only('Riz test', 'Biscuits test');
  await foot()
    .getByRole('button', { name: /Remplir/ })
    .click();
  await expect.poll(() => shop.cart[RICE.ean], { timeout: 30_000 }).toBe(2);
  await expect.poll(async () => (await counts())[2], { timeout: 30_000 }).toBe(1);
  await storePage().close();
  await done('Remplissage arrêté');
  await expect(message()).toContainText("L'onglet Carrefour a été fermé. 1 produit est déjà au panier.");
  await expect(message()).toHaveAttribute('role', 'alert');
  // In sight wherever the list is, at both widths.
  for (const width of [320, 600]) {
    await panel.setViewportSize({ width, height: 560 });
    for (const top of [0, 9_999]) {
      await page().evaluate((e, y) => e.scrollTo(0, y), top);
      await expect(message()).toBeInViewport({ ratio: 1 });
      await expect(foot()).toBeInViewport({ ratio: 1 });
    }
    expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await shot('erreur');
  await message().getByRole('button', { name: 'Réessayer' }).click();
  await done('1 produit ajouté au panier');
  expect(shop.cart).toEqual({ [RICE.ean]: 2, [BISCUITS.ean]: 1 });
});

test('R-INV-02 to R-INV-04: the invoices are sent once, the ones Itadaki has are not fetched, a refusal says why', async () => {
  const get = async () => {
    shop.asked = [];
    await foot().getByRole('button', { name: 'Récupérer les factures' }).click();
  };
  await header('Factures');
  await expect(page()).toContainText('20 factures au plus');
  shop.invoices = 'order'; // two pages further: the order, then the page that makes its invoice
  await get();
  await expect(foot().getByRole('button', { name: 'Lecture des commandes…' })).toBeDisabled();
  await expect(foot().getByRole('button', { name: 'Arrêter' })).toBeVisible();
  await done('1 facture ajoutée');
  // Nothing else was opened: a link beside orders again.
  expect([...new Set(shop.asked)]).toEqual([
    ORDERS,
    `${ORDERS}/en-ligne/123456`,
    '/services/facture/123456',
    '/documents/123456',
  ]);
  shop.invoices = 'list';
  await get();
  await done('Aucune nouvelle facture');
  await expect(message()).toContainText('1 déjà connue.');

  shop.invoices = 'numbers';
  await get();
  await done('1 facture ajoutée');
  await expect(message()).toContainText('1 déjà connue, 1 refusée.');
  await expect(message()).toHaveAttribute('role', 'status'); // a mixed result is a success
  expect(shop.asked).toEqual([ORDERS, '/documents/900000012', '/documents/900000099']);
  await expect(page()).toContainText('Dernière récupération');
  await expect(page()).toContainText('Facture du 17/11/2026 refusée');
  await expect(page()).toContainText('Les lignes lues ne tombent pas sur le total. Rien');
  await expect(page().getByRole('button', { name: 'Ouvrir la facture' })).toBeVisible();
  await shot('factures');
  const kept = await storePage().context().request.get('/api/invoices');
  expect((await kept.json()).refused).toMatchObject([{ number: '900000099', reason: 'total' }]);

  shop.invoices = 'wrong'; // nothing but a refusal: red
  await get();
  await done('1 facture refusée');
  await expect(message()).toHaveAttribute('role', 'alert');
  shop.invoices = 'none';
  await get();
  await done('Aucune facture trouvée');
  await expect(page()).toContainText('Facture du 17/11/2026 refusée'); // the last time something was found
  expect(await diagnostic()).not.toMatch(/Camille|Exemple|900000099/);
});

test('R-STORE-02: a store that cannot be filled yet still gives its links', async () => {
  await panel.getByLabel('Magasin', { exact: true }).selectOption({ label: 'La Fourche' });
  await expect(page()).toContainText("n'existe pas encore pour La Fourche");
  await expect(foot()).toBeHidden();
  const opened = context.waitForEvent('page').catch(() => null);
  await line('Riz test')
    .getByRole('button', { name: /^Chercher/ })
    .click();
  await expect
    .poll(() => context.pages().map((p) => p.url()))
    .toContainEqual(expect.stringContaining('lafourche.fr/search?q=Riz%20panier'));
  await (await opened)?.close();
  await panel.bringToFront();
  await panel.getByLabel('Magasin', { exact: true }).selectOption({ label: 'Carrefour' });
  await expect(foot().getByRole('button', { name: /Remplir/ })).toBeVisible();
});

test('R-CART-03: a check for robots waits for the user, then goes on', async () => {
  shop.challenge = 1;
  await only('Biscuits test');
  await fill();
  await expect(panel.getByRole('alert')).toContainText('Carrefour demande une vérification', {
    timeout: 40_000,
  });
  expect(shop.asked).toHaveLength(1); // nothing is tried meanwhile
  await shot('pause');
  await foot().getByRole('button', { name: 'Continuer' }).click();
  await done('1 produit ajouté');
});

test('R-CART-03: a question of the store waits for the user; Stop leaves the cart as it is', async () => {
  shop.dialog = true;
  await only('Biscuits test');
  await fill();
  await expect(panel.getByRole('alert')).toContainText('pose une question', { timeout: 40_000 });
  shop.dialog = false; // the store is chosen
  await foot().getByRole('button', { name: 'Continuer' }).click();
  await done('1 produit ajouté');
  expect(shop.cart).toEqual({ [BISCUITS.ean]: 1 });
  await fresh();
  shop.cart = {};
  shop.challenge = 9;
  await only('Biscuits test');
  await fill();
  await expect(panel.getByRole('alert')).toBeVisible({ timeout: 40_000 });
  await foot().getByRole('button', { name: 'Arrêter' }).click();
  await done('Remplissage arrêté');
  await expect(message()).toHaveAttribute('role', 'status'); // asked by the user: not a failure
  await expect(foot().getByRole('button', { name: 'Remplir le panier (1)' })).toBeVisible();
  expect(shop.cart).toEqual({});
});

test('R-CART-02: a counter made of pictures only is read too', async () => {
  shop.icons = true;
  await only('Riz test');
  await fill();
  await done('1 produit ajouté');
  expect(shop.cart).toEqual({ [RICE.ean]: 2 });
});

test('R-CART-04: a list changed in Itadaki shows by itself, the ticks are kept', async () => {
  await only('Biscuits test');
  const before = await counts();
  await addLine('Poivre sans produit');
  await expect.poll(counts, { timeout: 15_000 }).toEqual([before[0], before[1] + 1, before[2]]);
  await expect(line('Biscuits test').getByRole('checkbox')).toBeChecked();
  await expect(line('Riz test').getByRole('checkbox')).not.toBeChecked();
});

test('R-EXT-05: the settings say whether Itadaki answers; a success leaves by itself, unless it is being read', async () => {
  await header('Réglages');
  await expect(page()).toContainText('Connecté à Itadaki');
  await expect(page()).toContainText('Jeton en lecture et écriture');
  await expect(page()).toContainText('À jour');
  await shot('reglages');
  await page().locator('#diagnostic summary').click();
  await header('Panier');
  await only('Biscuits test');
  await fill();
  await done('1 produit ajouté');
  await message().hover();
  await panel.waitForTimeout(9_000);
  await expect(message()).toBeVisible();
  await panel.mouse.move(5, 5);
  await expect(message()).toBeHidden({ timeout: 10_000 });
  // By keyboard alone, the focus stays on what was used.
  await tab('Au panier').focus();
  await panel.keyboard.press('Enter');
  await expect(tab('Au panier')).toBeFocused();
  // Night, and the narrowest panel.
  await panel.emulateMedia({ colorScheme: 'dark' });
  await step('À régler');
  await shot('nuit');
  await shot('etroit', 320, 700);
  await step('Au panier');
  await shot('large', 600, 700);
  await panel.emulateMedia({ colorScheme: 'light' });
});

test('R-EXT-01: Itadaki gives the extension to download, with what to do', async ({ page }) => {
  await login(page);
  await page.goto('/administration#extension');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Télécharger l'extension/ }).click(),
  ]);
  expect(file.suggestedFilename()).toBe('itadaki-extension.zip');
  await expect(page.locator('#extension')).toContainText('Mode développeur');
});

test('R-EXT-03: a browser that cannot show the folder gets what to do by hand', async ({ baseURL }) => {
  const { context: own, dir } = await launch(baseURL, '0.0.9');
  try {
    const worker = own.serviceWorkers()[0] ?? (await own.waitForEvent('serviceworker'));
    const address = `chrome-extension://${new URL(worker.url()).host}/panel.html`;
    await own.addInitScript(() => Object.assign(window, { showDirectoryPicker: undefined })); // as Brave does
    const old = await own.newPage();
    await old.goto(address);
    await old.getByLabel("Adresse d'Itadaki").fill(baseURL ?? '');
    await old.getByLabel("Jeton d'accès").fill('inconnu');
    await old.getByRole('button', { name: 'Enregistrer' }).click();
    const update = old.locator('#update');
    await expect(update).toContainText("L'extension n'est pas à jour");
    await expect(update.getByRole('button', { name: 'Mettre à jour' })).toHaveCount(0);
    // R-EXT-04: on the three pages, whatever is open.
    for (const name of ['Factures', 'Réglages', 'Panier']) {
      await old.locator('header').getByRole('button', { name }).click();
      await expect(update).toBeInViewport({ ratio: 1 });
    }
    await update.getByRole('button', { name: 'Télécharger' }).click();
    await expect(old.locator('#message')).toContainText('Téléchargement impossible'); // the token is refused
    await old.locator('header').getByRole('button', { name: 'Réglages' }).click();
    await expect(old.locator('#page')).toContainText('Non connecté à Itadaki');
    await old.getByLabel("Jeton d'accès").fill(token);
    await old.getByRole('button', { name: 'Enregistrer' }).click();
    const [file] = await Promise.all([
      old.waitForEvent('download'),
      update.getByRole('button', { name: 'Télécharger' }).click(),
    ]);
    expect(file.suggestedFilename()).toBe('itadaki-extension.zip');
    await expect(update).toContainText('puis recharger');
    if (process.env.SHOTS) {
      await old.setViewportSize({ width: 400, height: 820 });
      await old.screenshot({ path: `${process.env.SHOTS}/ext-maj.png` });
    }
    // The files replaced by the user, then the last button: the extension starts again.
    const closed = old.waitForEvent('close');
    writeFileSync(join(dir, 'fill.js'), readFileSync(join(SOURCE, 'fill.js')));
    const restart = update.getByRole('button', { name: "Recharger l'extension" });
    await restart.click().catch((e: Error) => {
      if (!/has been closed/.test(e.message)) throw e; // the restart may close the panel before the click is over
    });
    await closed;
  } finally {
    await own.close();
  }
});

test('R-EXT-02: an older extension brings itself up to date from Itadaki', async ({ baseURL }) => {
  const current = JSON.parse(readFileSync(join(SOURCE, 'manifest.json'), 'utf8')).version;
  await expect(panel.locator('#update')).toBeHidden(); // ours is the one of Itadaki
  const { context: own, dir } = await launch(baseURL, '0.0.9');
  try {
    const worker = own.serviceWorkers()[0] ?? (await own.waitForEvent('serviceworker'));
    const address = `chrome-extension://${new URL(worker.url()).host}/panel.html`;
    // As in the browser of the user: without the developer mode, Chrome turns it off when it restarts.
    const mode = await own.newPage();
    await mode.goto('chrome://extensions');
    await mode.evaluate(() =>
      (
        globalThis as unknown as {
          chrome: { developerPrivate: { updateProfileConfiguration: (x: object) => Promise<void> } };
        }
      ).chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }),
    );
    const old = await own.newPage();
    await old.goto(address);
    // The window of the system to choose a folder cannot be used here: the one shown writes in the real folder.
    await old.exposeFunction('readHere', (path: string) => readFileSync(join(dir, path), 'utf8'));
    await old.exposeFunction('writeHere', (path: string, bytes: number[]) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), Buffer.from(bytes));
    });
    const choose = (wrong: boolean) =>
      old.evaluate((other) => {
        const w = window as unknown as Record<string, (...a: unknown[]) => Promise<string>>;
        const folder = (at: string): unknown => ({
          getDirectoryHandle: async (name: string) => folder(`${at}${name}/`),
          getFileHandle: async (name: string) => ({
            getFile: async () => ({
              text: async () => (other ? '{"version":"1.0"}' : w.readHere(at + name)),
            }),
            createWritable: async () => ({
              write: async (b: Blob) => w.writeHere(at + name, [...new Uint8Array(await b.arrayBuffer())]),
              close: async () => {},
            }),
          }),
        });
        Object.assign(window, { showDirectoryPicker: async () => folder('') });
      }, wrong);
    await old.getByLabel("Adresse d'Itadaki").fill(baseURL ?? '');
    await old.getByLabel("Jeton d'accès").fill('inconnu');
    await old.getByRole('button', { name: 'Enregistrer' }).click();
    const update = old.locator('#update');
    await expect(update).toContainText(`Version 0.0.9 installée, ${current} disponible.`);
    const version = () => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).version;

    await choose(true);
    await update.getByRole('button', { name: 'Mettre à jour' }).click();
    await expect(old.locator('#message')).toContainText("Ce dossier n'est pas celui de l'extension");
    expect(version()).toBe('0.0.9');

    await choose(false);
    writeFileSync(join(dir, 'fill.js'), '// an old file');
    await update.getByRole('button', { name: 'Mettre à jour' }).click();
    await expect.poll(version).toBe(current);
    expect(readFileSync(join(dir, 'fill.js'))).toEqual(readFileSync(join(SOURCE, 'fill.js')));
    expect(readFileSync(join(dir, 'icons/48.png'))).toEqual(readFileSync(join(SOURCE, 'icons/48.png')));
    // Restarted by itself in the new version, with its settings.
    await expect(async () => {
      const again = await own.newPage();
      await again.goto(address);
      await expect(again.locator('#settings')).toHaveCount(0, { timeout: 1_000 }); // its settings are kept
      await expect(again.locator('#update')).toBeHidden();
      await again.locator('header').getByRole('button', { name: 'Réglages' }).click();
      await expect(again.locator('#version')).toContainText(current, { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
  } finally {
    await own.close();
  }
});
