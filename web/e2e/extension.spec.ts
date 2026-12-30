import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { type BrowserContext, chromium, expect, type Page, test } from '@playwright/test';
import { login } from './helpers';

// The extension in a real Chromium, the real server of Itadaki, and a made-up store at the address of Carrefour.
const SOURCE = new URL('../../extension', import.meta.url).pathname;
const INVOICE = new URL('./fixtures/invoice.pdf', import.meta.url).pathname;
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
  invoices: 'list' | 'order' | 'none';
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
  const inside =
    path === ORDERS
      ? again + ({ list: invoice, order, none: '' } as const)[shop.invoices]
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
      <a href="/p/un-produit-${p.ean}?s=1"><div data-testid="product-card-title-container"><span>${p.brand ?? ''}</span><h3>${p.name}</h3></div></a>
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
let addLine: (name: string) => Promise<unknown>;

const line = (name: string) => panel.locator('#lines li').filter({ hasText: name });
const failed = (name: string) => panel.locator('#failed li').filter({ hasText: name });
const done = (n: number, of = n) =>
  expect(panel.getByRole('status')).toHaveText(`Terminé : ${n} sur ${of} dans le panier.`, {
    timeout: 60_000,
  });
const unfold = async () => {
  if (!(await panel.locator('#ready').evaluate((d: HTMLDetailsElement) => d.open)))
    await panel.locator('#ready > summary').click();
};
const only = async (...names: string[]) => {
  await unfold();
  await panel.getByRole('button', { name: 'Rien' }).click();
  for (const n of names) await line(n).getByRole('checkbox').check();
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
    if (url.pathname === '/documents/123456')
      return r.fulfill({ contentType: 'application/pdf', body: readFileSync(INVOICE_2) });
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
  const { token } = await send('post', '/tokens', { name: 'extension', scope: 'write' });

  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  panel = await context.newPage();
  await panel.goto(`chrome-extension://${new URL(worker.url()).host}/panel.html`);
  await panel.getByLabel("Adresse d'Itadaki").fill(`${baseURL}/semaine`);
  await panel.getByLabel("Jeton d'accès").fill(token);
  await panel.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(line('Riz test')).toBeVisible();
});

test.afterAll(() => context?.close());

test.beforeEach(() => {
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
});

const fill = async () => {
  await panel.getByRole('button', { name: /Remplir le panier/ }).click();
};

test('R-CART-01, R-CART-02: the exact product, the right number of packs, twice without doubling', async () => {
  await expect(panel.locator('#week')).toHaveText(/^Semaine du \d+ [a-zéû]+$/);
  await expect(line('Riz test')).toContainText('× 2'); // two lines of the list, one product
  await expect(panel.locator('#missing')).toContainText('Sans produit choisi');
  await only('Riz test', 'Biscuits test');
  await fill();
  await expect(panel.getByRole('status')).toHaveText('Terminé : 2 sur 2 dans le panier.', {
    timeout: 40_000,
  });
  await expect(line('Riz test')).toContainText('Ajouté : 2 dans le panier');
  expect(shop.cart).toEqual({ [RICE.ean]: 2, [BISCUITS.ean]: 1 });
  if (process.env.SHOTS) {
    await panel.setViewportSize({ width: 360, height: 800 });
    await panel.screenshot({ path: `${process.env.SHOTS}/panel.png` });
  }
  await fill();
  await expect(line('Riz test')).toContainText('Déjà dans le panier : 2', { timeout: 40_000 });
  await expect(panel.getByRole('status')).toHaveText('Terminé : 2 sur 2 dans le panier.', {
    timeout: 40_000,
  });
  expect(shop.cart).toEqual({ [RICE.ean]: 2, [BISCUITS.ean]: 1 });
});

test('R-CART-09: a store slow to keep the second pack still gets it', async () => {
  shop.late = 1_300;
  await only('Riz test', 'Biscuits test');
  await fill();
  await done(2);
  expect(shop.cart).toEqual({ [RICE.ean]: 2, [BISCUITS.ean]: 1 });
});

test('R-CART-01: the store ignores barcodes: found by its name, never the product beside it', async () => {
  shop.noEanSearch = true;
  await only('Riz test');
  await fill();
  await expect(panel.getByRole('status')).toHaveText('Terminé : 1 sur 1 dans le panier.', {
    timeout: 40_000,
  });
  expect(shop.cart).toEqual({ [RICE.ean]: 2 });
});

test('R-CART-01: a product not sold is said, nothing is put in its place', async () => {
  await only('Oignon Jaune vrac');
  await fill();
  await done(0, 1);
  await expect(failed('Oignon Jaune vrac')).toContainText('Introuvable dans ce magasin');
  await expect(failed('Oignon Jaune vrac').getByRole('button')).toHaveCount(0);
  expect(shop.cart).toEqual({});
  await panel.locator('#report > summary').click();
  const report = panel.getByRole('textbox', { name: 'Diagnostic' });
  await expect(report).toHaveValue(/un-produit-/);
  await expect(report).not.toHaveValue(/Camille/); // the header holds the name of the customer
});

test('R-CHECK-02, R-CART-06: another size of the same product is taken, and kept in Itadaki', async () => {
  shop.sold = [BIG_NUGGETS];
  await expect(line('Nuggets')).toContainText('× 2'); // 2 × 200 g wanted
  await only('Nuggets');
  await fill();
  await done(1);
  expect(shop.cart).toEqual({ [BIG_NUGGETS.ean]: 1 }); // 400 g
  await expect(line('Nuggets')).toContainText('à la place : Nuggets dorés DODU, 400g');
  // The list of Itadaki now holds it: read again by itself, and found at once by its barcode.
  await panel.bringToFront();
  await expect(line('Nuggets')).toContainText('× 1', { timeout: 15_000 });
  shop.asked = [];
  await only('Nuggets');
  await fill();
  await done(1);
  expect(shop.cart).toEqual({ [BIG_NUGGETS.ean]: 1 });
  expect(shop.asked).toEqual([BIG_NUGGETS.ean]);
});

test('R-CART-05: three products to choose from, the ones bought before first; the choice is kept', async () => {
  shop.sold = COUSINS;
  await only('Coco lait');
  await fill();
  await done(0, 1);
  expect(shop.cart).toEqual({}); // nothing without the user
  const choices = failed('Coco lait').getByRole('button');
  await expect(choices).toHaveCount(3);
  await expect(failed('Coco lait').getByRole('link', { name: 'Voir : Coco lait entier' })).toHaveAttribute(
    'href',
    `https://www.carrefour.fr/p/un-produit-${COUSINS[3].ean}`,
  );
  await expect(choices.first()).toContainText(/Coco lait entier\s*40cl · 2,10\s€ · × 2 · déjà acheté/);
  await expect(choices.filter({ hasText: 'vrac' })).toHaveCount(0); // sold by someone else
  await expect(panel.locator('#ready')).not.toHaveAttribute('open'); // what is left to do comes first
  if (process.env.SHOTS) {
    await panel.setViewportSize({ width: 360, height: 800 });
    await panel.screenshot({ path: `${process.env.SHOTS}/choices.png` });
  }
  await choices.first().click();
  await done(1);
  expect(shop.cart).toEqual({ [COUSINS[3].ean]: 2 });
  await expect(failed('Coco lait')).toHaveCount(0);
  await panel.bringToFront();
  await expect(panel.locator('#lines')).toContainText('Coco lait entier', { timeout: 15_000 });
});

test('R-CART-07: what is left has a link to the search of the store, and the list folds', async () => {
  await unfold();
  await expect(line('Riz test')).toBeVisible();
  await panel.locator('#ready > summary').click();
  await expect(line('Riz test')).toBeHidden();
  const salt = panel.locator('#missing').getByRole('link', { name: 'Sel sans produit' });
  await panel.locator('#missing > summary').click();
  await expect(salt).toHaveAttribute('href', 'https://www.carrefour.fr/s?q=Sel%20sans%20produit');
  await salt.click();
  await expect.poll(() => shop.asked).toEqual(['Sel sans produit']);
  await panel.locator('#missing > summary').click();
});

/** The tab of the store, where the user works by hand. */
const storePage = () => {
  const tab = context.pages().find((p) => p.url().startsWith('https://www.carrefour.fr/'));
  if (!tab) throw new Error('no tab of the store');
  return tab;
};

test('R-CART-10: a product put in the cart by hand is attached to the line it was looked for', async () => {
  shop.sold = [SPONGE];
  shop.cart = { [OTHER.ean]: 1 }; // there before: a page that shows it is not a choice
  await addLine('éponge à la main');
  const sponge = panel.locator('#missing li').filter({ hasText: 'éponge à la main' });
  await panel.bringToFront();
  await expect(sponge).toBeAttached({ timeout: 15_000 });
  await panel.locator('#missing').evaluate((d: HTMLDetailsElement) => {
    d.open = true;
  });
  await sponge.getByRole('link').click();
  await expect.poll(() => shop.asked).toEqual(['éponge à la main']);
  const card = storePage().locator('article').filter({ hasText: SPONGE.name });
  await expect(card.getByRole('button', { name: 'Acheter' })).toBeVisible();
  await panel.waitForTimeout(1_500); // the panel looks at the page once
  await expect(sponge).not.toContainText('Ajouté à la main');
  await card.getByRole('button', { name: 'Acheter' }).click();
  await panel.bringToFront();
  // Itadaki has kept it: the line has a product from now on.
  await expect(line(SPONGE.name)).toContainText('Ajouté à la main : 1 × Éponge verte', { timeout: 15_000 });
  await expect(sponge).toHaveCount(0);
});

test('R-CART-11: the cart is checked against the list, line by line', async () => {
  const check = () => panel.getByRole('button', { name: 'Vérifier le panier' }).click();
  const gap = (name: string) =>
    panel.locator('#gaps li').filter({ has: panel.locator('strong, a', { hasText: name }) });
  shop.cart = { [RICE.ean]: 1, [BISCUITS.ean]: 1, [COUSINS[4].ean]: 3 };
  await check();
  await expect(panel.getByRole('status')).toContainText('À regarder', { timeout: 20_000 });
  await expect(gap('Riz test')).toContainText('1 dans le panier, 2 voulus');
  await expect(gap('Oignon Jaune vrac')).toContainText('Absent du panier');
  await expect(gap('Coco lait bio')).toContainText('Dans le panier (3), pas sur la liste');
  await expect(gap('Biscuits test')).toHaveCount(0);
  await expect(gap(OTHER.name)).toHaveCount(0); // only advised by the store
  if (process.env.SHOTS) {
    await panel.setViewportSize({ width: 360, height: 1200 });
    await panel.screenshot({ path: `${process.env.SHOTS}/gaps.png` });
  }
  // The user says which one it is: said to Itadaki, for the next times too.
  await gap('Sel sans produit').getByRole('combobox').selectOption({ label: 'Coco lait bio' });
  await expect(gap('Sel sans produit')).toHaveCount(0);
  await panel.bringToFront();
  await expect(line('Coco lait bio')).toBeAttached({ timeout: 15_000 });

  shop.unreadable = true;
  await check();
  await expect(panel.getByRole('status')).toContainText('Panier illisible', { timeout: 20_000 });
  await expect(panel.locator('#gaps')).toBeHidden(); // never « OK » nor « missing » by mistake
  await panel.locator('#report').evaluate((d: HTMLDetailsElement) => {
    d.open = true;
  });
  await expect(panel.getByRole('textbox', { name: 'Diagnostic' })).not.toHaveValue(/Camille|12/);
});

test('R-INV-02: the invoices of the store are sent to Itadaki once', async () => {
  const get = () => panel.getByRole('button', { name: 'Récupérer les factures' }).click();
  const status = panel.getByRole('status');
  shop.invoices = 'order'; // two pages further: the order, then the page that makes its invoice
  await get();
  await expect(status).toHaveText('Factures : 1 ajoutées, 0 déjà connues, 0 refusées.', { timeout: 40_000 });
  // Nothing else was opened: a link beside orders again.
  expect([...new Set(shop.asked)]).toEqual([ORDERS, `${ORDERS}/en-ligne/123456`, '/services/facture/123456']);
  shop.invoices = 'list';
  await get();
  await expect(status).toHaveText('Factures : 0 ajoutées, 1 déjà connues, 0 refusées.', { timeout: 30_000 });
  shop.invoices = 'none';
  await get();
  await expect(status).toContainText('Aucune facture trouvée', { timeout: 30_000 });
  await panel.locator('#report').evaluate((d: HTMLDetailsElement) => {
    d.open = true;
  });
  await expect(panel.getByRole('textbox', { name: 'Diagnostic' })).not.toHaveValue(/Camille|Exemple/);
});

test('R-STORE-02: a store that cannot be filled yet still gives its links', async () => {
  await panel.getByLabel('Magasin', { exact: true }).selectOption({ label: 'La Fourche' });
  await expect(panel.getByRole('status')).toContainText("n'existe pas encore pour La Fourche");
  await expect(panel.getByRole('button', { name: /Remplir/ })).toBeHidden();
  await panel.locator('#failed').evaluate((d: HTMLDetailsElement) => {
    d.open = true;
  });
  await expect(failed('Riz test').getByRole('link')).toHaveAttribute(
    'href',
    'https://lafourche.fr/search?q=Riz%20panier',
  );
  await panel.getByLabel('Magasin', { exact: true }).selectOption({ label: 'Carrefour' });
  await expect(panel.getByRole('button', { name: /Remplir/ })).toBeVisible();
  await expect(line('Riz test')).toBeAttached();
});

test('R-CART-03: a check for robots waits for the user, then goes on', async () => {
  shop.challenge = 1;
  await only('Biscuits test');
  await fill();
  await expect(panel.getByRole('alert')).toContainText('vérification anti-robot', { timeout: 40_000 });
  expect(shop.asked).toHaveLength(1); // nothing is tried meanwhile
  await panel.getByRole('button', { name: 'Continuer' }).click();
  await expect(panel.getByRole('status')).toHaveText('Terminé : 1 sur 1 dans le panier.', {
    timeout: 40_000,
  });
});

test('R-CART-03: a question of the store waits for the user; Stop leaves the cart as it is', async () => {
  shop.dialog = true;
  await only('Biscuits test');
  await fill();
  await expect(panel.getByRole('alert')).toContainText('pose une question', { timeout: 40_000 });
  shop.dialog = false; // the store is chosen
  await panel.getByRole('button', { name: 'Continuer' }).click();
  await expect(panel.getByRole('status')).toHaveText('Terminé : 1 sur 1 dans le panier.', {
    timeout: 40_000,
  });
  expect(shop.cart).toEqual({ [BISCUITS.ean]: 1 });
  shop.cart = {};
  shop.challenge = 9;
  await fill();
  await expect(panel.getByRole('alert')).toBeVisible({ timeout: 40_000 });
  await panel.getByRole('button', { name: 'Arrêter' }).click();
  await expect(panel.getByRole('status')).toContainText('Arrêté');
  expect(shop.cart).toEqual({});
});

test('R-CART-02: a counter made of pictures only is read too', async () => {
  shop.icons = true;
  await only('Riz test');
  await fill();
  await expect(panel.getByRole('status')).toHaveText('Terminé : 1 sur 1 dans le panier.', {
    timeout: 40_000,
  });
  expect(shop.cart).toEqual({ [RICE.ean]: 2 });
});

test('R-CART-04: a list changed in Itadaki shows by itself, the ticks are kept', async () => {
  await panel.bringToFront();
  await only('Biscuits test');
  const missing = panel.locator('#missing li');
  const before = await missing.count(); // the tests before may have given a product to a line
  await addLine('Poivre sans produit');
  await expect(missing).toHaveCount(before + 1, { timeout: 15_000 });
  await expect(line('Biscuits test').getByRole('checkbox')).toBeChecked();
  await expect(line('Riz test').getByRole('checkbox')).not.toBeChecked();
  await addLine('Cumin sans produit');
  await panel.getByRole('button', { name: 'Relire la liste' }).click();
  await expect(missing).toHaveCount(before + 2, { timeout: 3_000 });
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
    await expect(update).toContainText("de l'extension disponible.");
    await expect(update.getByRole('button', { name: 'Mettre à jour' })).toBeHidden();
    await expect(update.getByRole('listitem')).toHaveCount(3);
    await expect(update.getByRole('link', { name: 'Ouvrir Itadaki' })).toHaveAttribute(
      'href',
      `${baseURL}/administration#extension`,
    );
    // The files replaced by the user, then the last button: the extension starts again.
    const closed = old.waitForEvent('close');
    writeFileSync(join(dir, 'fill.js'), readFileSync(join(SOURCE, 'fill.js')));
    const restart = update.getByRole('button', { name: "Redémarrer l'extension" });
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
    await expect(update).toContainText(`Version ${current} de l'extension disponible.`);
    const version = () => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).version;

    await choose(true);
    await update.getByRole('button', { name: 'Mettre à jour' }).click();
    await expect(update).toContainText("Ce dossier n'est pas celui de l'extension");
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
      await expect(again.locator('#version')).toHaveText(current, { timeout: 1_000 });
      await expect(again.locator('#settings')).toBeHidden();
    }).toPass({ timeout: 15_000 });
  } finally {
    await own.close();
  }
});
