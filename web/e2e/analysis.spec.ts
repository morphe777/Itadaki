import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { login } from './helpers';

const file = (name: string) => new URL(`./fixtures/${name}.pdf`, import.meta.url).pathname;
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS)
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: 'disabled' });
};
const night = (page: Page, on: boolean) =>
  page.evaluate((x) => {
    document.documentElement.dataset.theme = x ? 'dark' : 'light';
  }, on);
const send = async (page: Page, method: 'post' | 'put' | 'get', path: string, data?: unknown) => {
  const r = await page.request[method](`/api${path}`, data === undefined ? {} : { data });
  expect(r.ok(), `${path}: ${r.status()}`).toBe(true);
  return r.json();
};
/** « 1 234,50 € » → 1234.5 */
const amount = (text: string | null) =>
  Number(
    (text ?? '')
      .replace(/[^\d,−-]/g, '')
      .replace('−', '-')
      .replace(',', '.'),
  );

test('R-INV-03: invoices are imported in their own tab, a refused one says why and is in no total', async ({
  page,
}) => {
  await login(page);
  await page.goto('/analyse');
  await page.getByRole('tab', { name: 'Factures' }).click();
  await expect(page.getByRole('button', { name: '3 mois' })).toHaveCount(0); // the period is not about invoices
  await page
    .getByTestId('invoice-file')
    .setInputFiles([file('invoice'), file('invoice-2'), file('invoice-3'), file('invoice-wrong')]);
  await expect(page.getByText('Factures refusées : 1.')).toBeVisible();
  const last = page.getByTestId('last-retrieval');
  await expect(last).toContainText('par import de PDF');
  await expect(last).toContainText('ajoutées3déjà connue0refusée1');
  const refused = page.getByTestId('refused-invoice');
  await expect(refused).toContainText('Facture du 17/11/2026 refusée');
  await expect(refused).toContainText('Les lignes lues ne tombent pas sur le total.');
  await expect(refused).toContainText("ses achats manquent dans l'analyse");
  const rows = page.getByRole('row').filter({ hasText: 'Carrefour' });
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('03/11/2026'); // the last one first
  await shot(page, 'an-factures');
  await rows.first().click();
  const box = page.getByRole('dialog', { name: 'Facture Carrefour du 03/11/2026' });
  await expect(box).toContainText('Biscuits test');
  await expect(box).toContainText('Commande n° 900000001');
  await shot(page, 'an-facture');
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);

  // Dropped on the card: known already.
  const pdf = readFileSync(file('invoice')).toString('base64');
  const transfer = await page.evaluateHandle((data) => {
    const t = new DataTransfer();
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    t.items.add(new File([bytes], 'facture.pdf', { type: 'application/pdf' }));
    return t;
  }, pdf);
  await page.getByTestId('invoice-drop').dispatchEvent('drop', { dataTransfer: transfer });
  await expect(page.getByText('Factures lues : 0. Déjà connues : 1.')).toBeVisible();
  await expect(refused).toBeVisible(); // still not read: followed until it is
});

test('R-SPEND-01, R-SPEND-04: a week, its aisles, its invoice; an aisle shows its products', async ({
  page,
}) => {
  await login(page);
  for (const name of ['invoice', 'invoice-2', 'invoice-3'])
    await page.request.post('/api/invoices?store=carrefour', {
      data: readFileSync(file(name)),
      headers: { 'content-type': 'application/pdf' },
    });
  const all = await send(page, 'get', '/analysis');
  expect(all.paid).toBeCloseTo(
    all.orders.reduce((n: number, o: { paid: number }) => n + o.paid, 0),
    2,
  );
  await page.goto('/');
  await page.getByRole('link', { name: 'Analyse' }).click();
  await page.getByRole('button', { name: 'Tout', exact: true }).click();
  const figures = page.getByTestId('spend-figures');
  await expect(figures).toContainText('3 commandes');
  await expect(figures).toContainText('comparé à partir de 4 semaines'); // three weeks: nothing to compare with
  const aisles = page.getByTestId('spend-aisles');
  const total = async () => {
    const parts = await aisles
      .locator('li button')
      .evaluateAll((all) => all.map((b) => b.children[2].textContent));
    const rest = await aisles.locator('p span').textContent();
    return parts.reduce((n, x) => n + amount(x), 0) + amount(rest);
  };
  expect(await total()).toBeCloseTo(all.paid, 2);

  const bar = page.getByTestId('spend-columns').getByRole('button', { name: /^Semaine du 03\/11/ });
  await bar.click();
  await expect(bar).toHaveAttribute('aria-pressed', 'true');
  await expect(aisles).toContainText('Semaine du 03/11');
  expect(await total()).toBeCloseTo(12.7, 2);
  // The products of that week only; the filters are taken off one by one.
  await aisles.getByRole('button', { name: /^Épicerie/ }).click();
  const count = page.getByTestId('spend-count');
  await expect(count).toHaveText(/^2 produit\(s\), 8,00\s€$/);
  await page.getByRole('button', { name: 'Retirer le filtre : Semaine du 03/11' }).click();
  const grocery = all.aisles.find((x: { name: string }) => x.name === 'Épicerie').spent;
  await expect(count).toContainText(grocery.toFixed(2).replace('.', ','));
  await page.getByRole('button', { name: 'Retirer le filtre : Épicerie' }).click();
  await page.getByRole('searchbox', { name: 'Produit ou marque' }).fill('BISCÙIT');
  await expect(page.getByRole('row').filter({ hasText: 'Biscuits test' })).toHaveCount(1);
  await expect(count).toContainText('1 produit(s)');
  await page.getByRole('button', { name: 'Biscuits test' }).click(); // the card of the product
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Dépenses' }).click();
  await page.getByRole('link', { name: 'Voir la facture' }).click(); // the last week, chosen by itself
  await expect(page.getByRole('dialog', { name: 'Facture Carrefour du 03/11/2026' })).toBeVisible();
});

const day = (n: number) => new Date(Date.UTC(2026, 8, 22 + 7 * n)).toISOString().slice(0, 10);
const PAID = [155, 120, 177, 213, 162, 168, 162, 133, 144, 146, 235, 110, 139, 211];
const AISLES = [
  'Frais',
  'Épicerie',
  'Viande',
  'Fruits et légumes',
  'Boissons',
  'Maison',
  'Poisson',
  'Hygiène',
  '',
  'Traiteur',
];
/** Fourteen weeks, invented, in the shape the server gives. */
const invented = (mealWeeks: number) => {
  const product = (id: number, name: string, first: number, last: number) => ({
    id,
    name,
    brand: 'Marque',
    section: 'Frais',
    photo_url: '',
    bought: 10,
    spent: 100 - id,
    last: { price: last, unit: '' },
    price: { first, last, unit: '', percent: Math.round((last / first - 1) * 1000) / 10 },
  });
  const spend = (paid: number) => ({
    paid,
    aisles: AISLES.map((name, n) => ({ name, spent: Math.round((paid * 100 * (20 - n * 2)) / 110) / 100 })),
    rest: -0.01,
    bought: [{ id: 1, bought: 2, spent: 4.5 }],
  });
  const weeks = PAID.map((paid, n) => ({
    start: day(n),
    ...spend(paid),
    orders: [{ id: n + 1, day: day(n), paid }],
  }));
  const paid = PAID.reduce((a, b) => a + b, 0);
  const costs = [4.3, 3.9, 4.6, 4.4, 4.1, 3.8, 4, 3.7, 3.5, 3.6].slice(0, mealWeeks);
  return {
    since: null,
    ...spend(paid),
    orders: weeks.flatMap((w) => w.orders),
    weeks,
    months: [
      { start: '2026-09-01', whole: false, ...spend(275), orders: weeks[0].orders },
      { start: '2026-10-01', whole: true, ...spend(720), orders: weeks[2].orders },
      { start: '2026-11-01', whole: true, ...spend(585), orders: weeks[6].orders },
    ],
    average: { week: paid / PAID.length, month: 652.5 },
    meals: {
      weeks: costs.map((cost, n) => ({ start: day(n), food: cost * 40, meals: 11, served: 40, cost })),
      average: mealWeeks >= 4 ? 3.99 : null,
    },
    inflation: { percent: 0.5, products: 104 },
    products: [
      product(1, 'Yaourts vanille', 2.15, 2.25),
      product(2, 'Yaourts fraise', 2.19, 2.25),
      product(3, 'Œufs de plein air', 5.49, 5.55),
      product(4, 'Pizza jambon', 2.85, 2.75),
      product(5, 'Skyr nature', 2.09, 2.09),
    ],
    movers: [1, 2, 3, 4],
    quality: { shares: { a: 16, b: 26, c: 12.5, d: 11, e: 34.5 }, products: 22 },
    cheaper: [] as unknown[],
  };
};

test('R-SPEND-04, R-SPEND-07: the whole page in sight on a computer, with both measures, by day and by night', async ({
  page,
}) => {
  await login(page);
  let data = invented(10);
  await page.route('**/api/analysis*', (r) => r.fulfill({ json: data }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/analyse');
  const fits = () => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  const figures = page.getByTestId('spend-figures');
  await expect(figures).toContainText(/163\s€/);
  await expect(figures).toContainText(/environ 704\s€ par mois/);
  await expect(figures).toContainText('+30 %');
  await expect(figures).toContainText(/0,39\s€ de moins que la moyenne/);
  const chosen = page.getByTestId('spend-chosen');
  await expect(chosen).toContainText(/Semaine du 22\/12, 211\s€/);
  await expect(chosen).toContainText(/49\s€ de plus que la moyenne/);
  await shot(page, 'an-depenses');
  expect(await fits()).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Mois', exact: true }).click();
  await expect(
    page.getByRole('button', { name: /^septembre 2026 : 275\s€, mois incomplet, hors de la moyenne$/ }),
  ).toBeVisible();
  await expect(page.getByText(/^moyenne 653\s€$/)).toBeVisible();
  expect(await fits()).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Coût par repas' }).click();
  await expect(page.getByText(/^moyenne 3,99\s€$/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mois', exact: true })).toHaveCount(0);
  await expect(chosen).toContainText(/11 repas, 40 couverts, 0,39\s€ de moins que la moyenne/);
  await expect(chosen.getByRole('link', { name: 'Voir le menu' })).toHaveAttribute(
    'href',
    /start=2026-11-24/,
  );
  await shot(page, 'an-repas');
  expect(await fits()).toBeLessThanOrEqual(0);
  await night(page, true);
  await shot(page, 'an-nuit');
  await night(page, false);

  // By keyboard alone.
  const first = page.getByTestId('spend-columns').getByRole('button').first();
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(chosen).toContainText(/Semaine du 22\/09, 4,30\s€/);
  await expect(page.getByTestId('spend-aisles')).toContainText('Semaine du 22/09');
  await page.getByTestId('spend-aisles').getByRole('button', { name: 'Tout voir' }).click();
  await expect(page.getByTestId('spend-aisles')).toContainText('un clic montre les produits');

  // Three weeks measured: neither an average nor a gap.
  data = invented(3);
  await page.reload();
  await expect(figures).toContainText('semaine du 06/10, comparée à partir de 4');
  await page.getByRole('button', { name: 'Coût par repas' }).click();
  await expect(page.getByText(/^moyenne/)).toHaveCount(0);
  await expect(chosen).toHaveText(/11 repas, 40 couverts\s*Voir le menu/);
  data = invented(0);
  await page.reload();
  await page.getByRole('button', { name: 'Coût par repas' }).click();
  await expect(page.getByText(/une fois la semaine terminée/)).toBeVisible();

  // One column on a tablet, nothing cut.
  await page.setViewportSize({ width: 834, height: 1112 });
  await shot(page, 'an-tablette');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(834);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('R-SPEND-05, R-SPEND-08: prices that move; « Prefer » puts the cheaper one first, and is undone', async ({
  page,
}) => {
  await login(page);
  const make = (name: string) => send(page, 'post', '/products', { name, brand: 'Marque' });
  const [a, b] = [await make('Frites fines e2e'), await make('Frites au four e2e')];
  await send(page, 'put', '/ingredients', { name: 'Frites e2e', product_ids: [a.id] });
  const data = invented(10);
  const side = (p: { id: number; name: string }, price: number) => ({
    id: p.id,
    name: p.name,
    brand: 'Marque',
    price,
    unit: 'kg',
    nutriscore: 'c',
  });
  data.cheaper = [
    {
      needs: [{ name: 'frites e2e', product_ids: [a.id] }],
      now: side(a, 3.79),
      best: side(b, 2.06),
      percent: -45.6,
    },
  ];
  await page.route('**/api/analysis*', (r) => r.fulfill({ json: data }));
  await page.goto('/analyse');
  await page.getByRole('button', { name: 'Tout voir : Prix qui bougent' }).click();
  await expect(page.getByRole('button', { name: 'En hausse' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('spend-count')).toContainText('3 produit(s)');
  await page.getByRole('button', { name: 'En baisse' }).click();
  await expect(page.getByTestId('spend-count')).toContainText('1 produit(s)');
  await page.getByRole('button', { name: /^−3,5 %, Premier prix : 2,85/ }).focus();
  await page.getByRole('button', { name: 'Tous', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Skyr' })).toContainText('stable');
  await shot(page, 'an-produits');
  await page.getByRole('button', { name: 'Moins cher possible' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Frites au four' })).toContainText('−46 %');
  await shot(page, 'an-moins-cher');

  const kept: { product_ids: number[] }[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().endsWith('/api/ingredients')) kept.push(r.postDataJSON());
  });
  await page.getByRole('button', { name: 'Préférer Frites au four e2e' }).click();
  await expect(page.getByText('Frites au four e2e : pris en premier')).toBeVisible();
  expect(kept.map((x) => x.product_ids)).toEqual([[b.id, a.id]]);
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(page.getByText('Annulé.')).toBeVisible();
  expect(kept[1].product_ids).toEqual([a.id]);
});

test('the same « i » explains each page: steps, words, what is worth knowing', async ({ page }) => {
  await login(page);
  for (const [path, title, says] of [
    ['/analyse', "Comment marche l'analyse", 'petits-déjeuners'],
    ['/produits', 'Comment marchent les produits', 'Acheté ne veut pas dire validé'],
    ['/recettes', 'Comment marchent les recettes', 'Recette ou composant'],
    ['/courses', 'Comment marchent les courses', 'Sans réponse, le produit est acheté'],
  ] as const) {
    await page.goto(path);
    await page.getByRole('button', { name: title }).click();
    const box = page.getByRole('dialog', { name: title });
    await expect(box).toContainText(says);
    await shot(page, `aide-${path.slice(1)}`);
    await page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
  }
});
