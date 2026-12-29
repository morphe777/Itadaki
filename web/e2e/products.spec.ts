import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { login } from './helpers';

const INVOICE = new URL('./fixtures/invoice.pdf', import.meta.url).pathname; // made up, see tests/invoice_pdf.py
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

test('R-INV-01, R-PROD-02: an invoice fills the products; a price at another store', async ({ page }) => {
  await page.route(/favicon\.ico$/, (r) => r.abort()); // no network: the first letter shows
  await page.route('https://images.example.test/**', (r) =>
    r.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="200"><rect width="100" height="200" fill="teal"/></svg>',
    }),
  );
  // Bug: a first list still on its way during the import, thus empty, stayed on screen.
  let release = () => {};
  const imported = new Promise<void>((done) => {
    release = done;
  });
  await page.route(
    '**/api/products',
    async (r) => {
      const empty = await r.fetch();
      await imported;
      await r.fulfill({ response: empty }).catch(() => {}); // given up by the page: nobody waits for it
    },
    { times: 1 },
  );
  await login(page);
  const asked = page.waitForRequest('**/api/products');
  await page.getByRole('link', { name: 'Produits' }).click();
  await asked;
  await page.getByTestId('invoice-file').setInputFiles(INVOICE);
  await expect(page.getByText('Factures lues : 1. Déjà connues : 0. Nouveaux produits : 4.')).toBeVisible();
  release();
  await expect(page.getByRole('cell', { name: /^Biscuits test/ })).toBeVisible();
  await page.getByTestId('invoice-file').setInputFiles(INVOICE);
  await expect(page.getByText('Factures lues : 0. Déjà connues : 1.')).toBeVisible();
  await page.getByRole('button', { name: 'Riz test' }).click();
  const dialog = page.getByRole('dialog', { name: 'Riz test' });
  await dialog.getByRole('button', { name: 'Relire les scores' }).click();
  await expect(dialog.getByRole('img', { name: 'Santé : A' })).toBeVisible();
  await expect(dialog.getByLabel('Contenance')).toHaveValue('1'); // read too: « Save » must not erase it
  await expect(dialog.getByRole('img', { name: 'Photo de Riz test' })).toBeVisible();
  const other = dialog.getByTestId('store-intermarche');
  const link = dialog.getByLabel('Coller le lien du produit');
  await link.fill('https://shop.example.test/riz');
  await dialog.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(dialog.getByText(/aucune des enseignes/)).toBeVisible();
  await link.fill('https://www.intermarche.com/produit/riz/1'); // the address says which store it is
  await dialog.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(other.getByRole('link', { name: 'Voir le produit' })).toBeVisible();
  await expect(link).toHaveValue('');
  await other.getByRole('button', { name: 'Prix chez Intermarché : voir et ajouter' }).click();
  await other.getByRole('textbox', { name: 'Prix chez Intermarché' }).fill('2,60');
  await other.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(other.getByText(/2,60/).first()).toBeVisible();
  await shot(page, 'product');
  await dialog.getByLabel('Statut').selectOption({ label: 'Validé' });
  await dialog.getByRole('button', { name: 'Enregistrer' }).last().click();
  const row = page.getByRole('row', { name: /Riz test/ });
  await expect(row.getByText('Validé')).toBeVisible();
  await expect(row.getByText('BIO VILLAGE · 1 kg')).toBeVisible();
  await expect(row.getByText('Intermarché')).toBeVisible(); // the cheapest one
  await shot(page, 'products');
});

test('R-CLEAN-01, R-PROD-03: the AI corrects the cards, the user decides', async ({ page }) => {
  await login(page);
  await page.goto('/produits');
  await expect(page.getByRole('row', { name: /Oignon Jaune vrac/ })).toContainText('À classer');
  await page.getByRole('tab', { name: 'Relecture' }).click();
  await page.getByRole('button', { name: /Relire les fiches/ }).click();
  await expect(page.getByTestId('product-run')).toContainText('Dernière relecture');
  const cards = page.getByTestId('review');
  const onion = cards.filter({ hasText: 'Oignon Jaune vrac' });
  await expect(onion.getByText('Oignon Jaune', { exact: true })).toBeVisible();
  await expect(onion.getByText('Fruits', { exact: true })).toBeVisible();
  await shot(page, 'review');
  const milk = cards.filter({ hasText: 'Lait test' }); // missing on the invoice: no aisle known
  await milk.getByRole('button', { name: 'Refuser' }).click();
  await expect(milk).toBeHidden();
  await onion.getByRole('button', { name: 'Accepter' }).click();
  await expect(onion).toBeHidden();
  await expect(page.getByRole('button', { name: /Relire les fiches/ })).toBeDisabled();
  await page.getByRole('tab', { name: 'Produits' }).click();
  await expect(page.getByRole('row', { name: /Oignon Jaune/ })).toContainText('Fruits');
  await page.getByRole('button', { name: 'Oignon Jaune' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Rayon').selectOption('Légumes');
  await shot(page, 'review-aisle');
  await dialog.getByRole('button', { name: 'Enregistrer' }).last().click();
  await expect(page.getByRole('row', { name: /Oignon Jaune/ })).toContainText('Légumes');
});

test('R-PHOTO-05: a photo is looked for by hand, then removed', async ({ page }) => {
  const picture = 'https://pictures.example.test/biscuits.png';
  const body = { path: new URL('./fixtures/dish.png', import.meta.url).pathname, contentType: 'image/png' };
  let asked = '';
  await page.route('**/api/products/*/photo-search?*', (r) => {
    asked = new URL(r.request().url()).searchParams.get('q') ?? '';
    return r.fulfill({ json: [{ thumbnail: picture, url: picture }] });
  });
  await page.route('**/api/photo-proxy?*', (r) => r.fulfill(body));
  await page.route(picture, (r) => r.fulfill(body));
  await login(page);
  await page.goto('/produits');
  await page.getByRole('button', { name: 'Lait test' }).click();
  const dialog = page.getByRole('dialog', { name: 'Lait test' });
  await dialog.getByRole('button', { name: 'Chercher sur internet' }).click();
  await shot(page, 'product-photo-search');
  await dialog.getByRole('button', { name: 'Choisir la photo 1' }).click();
  expect(asked).toContain('Lait test');
  await expect(dialog.getByRole('img', { name: 'Photo de Lait test' })).toBeVisible();
  await shot(page, 'product-photo');
  await dialog.getByRole('button', { name: 'Enregistrer' }).last().click();
  const row = page.getByRole('row', { name: /Lait test/ });
  await expect(row.locator('img[src^="/api/photos/"]')).toBeVisible();
  await row.getByRole('button', { name: 'Lait test' }).click();
  await dialog.getByRole('button', { name: 'Retirer la photo' }).click();
  await dialog.getByRole('button', { name: 'Enregistrer' }).last().click();
  await expect(row.locator('img')).toHaveCount(0);
});

test('R-LINK-01: the AI links the ingredients, the user has the last word', async ({ page }) => {
  await login(page);
  await page.goto('/produits?tab=ingredients');
  await page.getByRole('button', { name: /L'IA choisit/ }).click();
  await expect(page.getByTestId('product-run')).toContainText('ingrédients reliés');
  const row = page.getByRole('row', { name: /Oignon/ });
  await expect(row.getByText("Choisi par l'IA")).toBeVisible();
  await row.getByRole('button').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('1 pièce')).toHaveValue('100');
  await dialog.getByLabel('Ajouter un de mes produits').fill('lait');
  await dialog.getByRole('button', { name: /Lait test/ }).click();
  await dialog.getByRole('button', { name: 'Préférer Lait test' }).click();
  await shot(page, 'ingredient');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(row.getByText('Lait test')).toBeVisible();
  await expect(row.getByText("Choisi par l'IA")).toBeHidden();
  await shot(page, 'ingredients');
});

test('R-ORDER-01: the shopping list shows the products, the packs and the order', async ({ page }) => {
  await login(page);
  await page.goto('/courses');
  await page.getByTestId('add-product').fill('Riz test');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  const row = page.getByRole('row').filter({ has: page.locator('input[value="Riz test"]') });
  await row.getByRole('button', { name: 'Produit à choisir' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Ajouter un de mes produits').fill('riz');
  await dialog.getByRole('button', { name: /Riz test/ }).click();
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(row.getByText(/1 × Riz test/)).toContainText('Intermarché 2,60');
  await expect(page.getByTestId('shopping-plan')).toContainText('Intermarché');
  await shot(page, 'shopping');
});

test('R-AUDIT-01: a better product is advised and takes the place', async ({ page }) => {
  await login(page);
  await page.goto('/produits');
  await page.getByRole('button', { name: 'Biscuits test' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Relire les scores' }).click();
  await expect(page.getByRole('dialog').getByRole('img', { name: 'Santé : E' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Annuler' }).click();
  await page.getByRole('tab', { name: 'Audit' }).click();
  await page.getByRole('button', { name: "Lancer l'audit" }).click();
  const card = page.getByTestId('audit').filter({ hasText: 'Très sucré.' });
  await expect(card.getByText('Le sucre est le premier ingrédient.')).toBeVisible();
  await shot(page, 'audit');
  await card.getByRole('button', { name: 'Remplacer par Biscuits test avoine' }).click();
  await expect(page.getByText('Biscuits test avoine passe en premier')).toBeVisible();
  await expect(card).toBeHidden();
});

test('R-STORE-01: a store is added in Administration', async ({ page }) => {
  await login(page);
  await page.goto('/administration#stores');
  const section = page.locator('#stores');
  await section.getByRole('button', { name: 'Ajouter' }).click();
  await section.getByLabel('Nom', { exact: true }).last().fill('Marché test');
  await section.getByLabel('Site', { exact: true }).last().fill('https://www.marche.example.test/x');
  await section.getByLabel('Produits par audit').fill('12');
  await section.getByLabel('Manque accepté (%)').fill('5');
  await shot(page, 'stores');
  await page.getByRole('button', { name: 'Enregistrer' }).last().click();
  await page.reload();
  await expect(section.getByLabel('Nom', { exact: true }).last()).toHaveValue('Marché test');
  await expect(section.getByLabel('Site', { exact: true }).last()).toHaveValue('marche.example.test');
  await expect(section.getByLabel('Manque accepté (%)')).toHaveValue('5');
  await page.goto('/produits');
  await page.getByRole('tab', { name: 'Audit' }).click();
  await expect(page.getByText('12 par audit')).toBeVisible();
});

test('R-LAST-03: a spoon of oil: « Il en reste ? », then the bottle leaves the order or comes back', async ({
  page,
}) => {
  await login(page);
  const send = async (method: 'post' | 'put' | 'patch', path: string, data: unknown) => {
    const r = await page.request[method](`/api${path}`, { data });
    expect(r.ok(), `${path}: ${r.status()}`).toBe(true);
    return r.json();
  };
  const oil = await send('post', '/products', { name: 'Huile e2e', amount: 1, amount_unit: 'l' });
  await send('put', `/products/${oil.id}/offers/carrefour`, { price: 7 });
  await send('put', '/ingredients', { name: 'Huile e2e', product_ids: [oil.id] });
  const dish = await send('post', '/recipes', {
    name: 'Plat à l’huile e2e',
    base_servings: 4,
    ingredients: [{ name: 'Huile e2e', quantity: 2, unit: 'c. à s.' }],
  });
  let week = await send('post', '/weeks/by-date/2028-03-07', {});
  week = await send('post', `/weeks/${week.id}/proposals`, { recipe_id: dish.id });
  const slot = week.slots.find((s: { covered: boolean; fixed: string }) => s.covered && !s.fixed);
  await send('patch', `/weeks/${week.id}/slots/${slot.id}`, { proposal_id: week.proposals[0].id });

  await page.goto('/courses?start=2028-03-07');
  await page.getByTestId('generate-list').click();
  const row = page.getByRole('row').filter({ has: page.locator('input[value="Huile e2e"]') });
  const plan = page.getByTestId('shopping-plan');
  await expect(row.getByText('Il en reste ?')).toBeVisible();
  await expect(plan).toContainText('1 article(s) à vérifier : en reste-t-il ?');
  await expect(row).toContainText('1 × Huile e2e'); // bought until it is answered
  await shot(page, 'stock-ask');
  await row.getByRole('button', { name: 'Oui' }).click();
  await expect(row.getByText('Encore à la maison')).toBeVisible();
  await expect(row).not.toContainText('1 × Huile e2e');
  await expect(plan).toContainText('1 encore à la maison');
  await shot(page, 'stock-home');
  await row.getByRole('button', { name: 'En acheter' }).click();
  await expect(row.getByText('À racheter')).toBeVisible();
  await expect(row).toContainText('1 × Huile e2e');

  // Said once for all in the window of the ingredient.
  await row.getByRole('button', { name: /1 × Huile e2e/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Se garde longtemps', { exact: true }).selectOption({ label: 'Non' });
  await shot(page, 'stock-setting');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(row.getByTestId('stock')).toHaveCount(0);
});

test('R-SPEND-01: the analysis adds up the invoices, by order, by aisle and by product', async ({ page }) => {
  await login(page);
  const r = await page.request.post('/api/invoices?store=carrefour', {
    data: readFileSync(INVOICE),
    headers: { 'content-type': 'application/pdf' },
  });
  expect(r.ok()).toBe(true);
  await page.goto('/');
  await page.getByRole('link', { name: 'Analyse' }).click();
  await page.getByRole('tab', { name: 'Tout' }).click();
  const figures = page.getByTestId('spend-figures');
  await expect(figures).toContainText('12,70 €');
  await expect(
    page.getByTestId('spend-columns').getByRole('button', { name: '03/11/2026 : 12,70 €' }),
  ).toBeVisible();
  await expect(page.getByTestId('spend-aisles')).toContainText('Épicerie');
  await page.getByRole('button', { name: 'Biscuits test' }).click(); // the card of the product
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await shot(page, 'analysis');
});

test('R-LAST-04: what no recipe uses is proposed when the invoices say it runs out', async ({ page }) => {
  await login(page);
  for (const file of ['invoice.pdf', 'invoice-2.pdf', 'invoice-3.pdf']) {
    const r = await page.request.post('/api/invoices?store=carrefour', {
      data: readFileSync(new URL(`./fixtures/${file}`, import.meta.url)),
      headers: { 'content-type': 'application/pdf' },
    });
    expect(r.ok()).toBe(true);
  }
  // Every 14 days until 2026-11-03: over on 2026-11-17.
  await page.request.post('/api/weeks/by-date/2026-11-17', { data: {} });
  await page.goto('/courses?start=2026-11-17');
  const card = page.getByTestId('restock');
  const add = card.getByRole('button', { name: 'Ajouter à la liste : Biscuits test' });
  await expect(add).toBeVisible();
  await card.getByRole('button', { name: 'Il en reste : Biscuits test' }).click();
  await expect(add).toHaveCount(0);
  await page.getByRole('button', { name: 'Annuler' }).click(); // clicked by mistake
  await add.click();
  await expect(add).toHaveCount(0);
  await expect(page.locator('input[value="Biscuits test"]')).toBeVisible();
});

test('R-LAST-05: the list is searched and filtered; what is at home or bought elsewhere is said', async ({
  page,
}) => {
  await login(page);
  const send = async (method: 'post' | 'put' | 'patch', path: string, data: unknown) => {
    const r = await page.request[method](`/api${path}`, { data });
    expect(r.ok(), `${path}: ${r.status()}`).toBe(true);
    return r.json();
  };
  const pepper = await send('post', '/products', { name: 'Moulin gris', brand: 'Épicéa' });
  await send('put', '/ingredients', { name: 'Poivre e2e', product_ids: [pepper.id] });
  const dish = await send('post', '/recipes', {
    name: 'Plat épicé e2e',
    base_servings: 4,
    ingredients: ['Poivre e2e', 'Cumin e2e', 'Sel e2e'].map((name) => ({ name, quantity: 1, unit: 'g' })),
  });
  let week = await send('post', '/weeks/by-date/2028-05-02', {});
  week = await send('post', `/weeks/${week.id}/proposals`, { recipe_id: dish.id });
  const slot = week.slots.find((s: { covered: boolean; fixed: string }) => s.covered && !s.fixed);
  await send('patch', `/weeks/${week.id}/slots/${slot.id}`, { proposal_id: week.proposals[0].id });
  await send('post', `/weeks/${week.id}/shopping`, {});

  await page.goto('/courses?start=2028-05-02');
  const count = page.getByTestId('line-count');
  const row = (name: string) => page.getByRole('row').filter({ has: page.locator(`input[value="${name}"]`) });
  await expect(count).toHaveText('3 article(s)');
  const search = page.getByRole('searchbox', { name: /Rechercher/ });
  await search.fill('epicea MOULIN'); // the product and its brand, without accents, in any order
  await expect(count).toHaveText('1 article(s)');
  await expect(row('Poivre e2e')).toBeVisible();
  await page.getByRole('button', { name: '2 article(s) sans produit.' }).click();
  await expect(search).toHaveValue('');
  await expect(row('Poivre e2e')).toHaveCount(0);
  await expect(row('Cumin e2e')).toBeVisible();
  await page.getByRole('button', { name: /1 article\(s\) à vérifier/ }).click(); // the question is found
  await expect(count).toHaveText('1 article(s)');
  await shot(page, 'list-filter');
  await row('Poivre e2e').getByRole('button', { name: 'Ne pas acheter' }).click();
  await expect(page.getByText('Aucun article ne correspond.')).toBeVisible();
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(row('Poivre e2e')).toBeVisible();
  await row('Poivre e2e').getByRole('button', { name: 'Ne pas acheter' }).click();
  await page.getByRole('button', { name: 'Tout afficher' }).click();
  await expect(row('Poivre e2e').getByRole('button', { name: 'Ne pas acheter' })).toBeVisible(); // to change it

  // The cupboard, all at once.
  await page.goto('/produits?tab=ingredients');
  await page.getByRole('combobox', { name: 'Afficher' }).selectOption({ label: 'Se gardent longtemps' });
  await page.getByRole('searchbox').fill('e2e');
  await page.getByRole('checkbox', { name: 'Sélectionner Cumin e2e' }).check();
  await page.getByRole('checkbox', { name: 'Sélectionner Sel e2e' }).check();
  await page.getByRole('button', { name: "J'en ai à la maison" }).click();
  for (const name of ['Cumin e2e', 'Sel e2e'])
    await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText("À la maison jusqu'au");
  await expect(page.getByRole('row', { name: /Poivre e2e/ })).toContainText('Ne pas acheter');
  await shot(page, 'cupboard');
  await page.getByRole('button', { name: 'Sel e2e' }).click();
  await page.getByRole('dialog').getByLabel('Achat').selectOption({ label: 'Acheter si besoin' });
  await shot(page, 'cupboard-dialog');
  await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('row', { name: /Sel e2e/ })).not.toContainText('À la maison');

  // On a phone, neither page is wider than the screen.
  await page.setViewportSize({ width: 375, height: 800 });
  for (const path of ['/produits?tab=ingredients', '/courses?start=2028-05-02', '/recettes?tab=components']) {
    await page.goto(path);
    await expect(page.getByRole('searchbox')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(375);
    await shot(page, `phone-${path.split(/[/?]/)[1]}`);
  }
});

test('R-PROD-04: several products are approved or rejected at once', async ({ page }) => {
  await login(page);
  for (const name of ['Lot e2e un', 'Lot e2e deux', 'Lot e2e trois'])
    expect((await page.request.post('/api/products', { data: { name } })).ok()).toBe(true);
  await page.goto('/produits');
  const filter = page.getByRole('combobox', { name: 'Afficher' });
  const lot = page.getByRole('row', { name: /Lot e2e/ });
  const open = async (label: string) => {
    await filter.selectOption({ label });
    await page.getByRole('searchbox').fill('lot e2e');
  };
  await open('À juger');
  await page.getByRole('checkbox', { name: 'Sélectionner Lot e2e un' }).check();
  await expect(page.getByRole('dialog')).toHaveCount(0); // ticking does not open the card
  await page.getByRole('checkbox', { name: 'Sélectionner Lot e2e deux' }).check();
  await shot(page, 'products-bulk');
  await page.getByRole('button', { name: 'Valider', exact: true }).click();
  await expect(page.getByText('2 produit(s) validé(s)')).toBeVisible();
  await expect(lot).toHaveCount(1); // the third one is left to judge
  await open('Validés');
  await expect(lot).toHaveCount(2);
  await page.getByRole('checkbox', { name: 'Tout sélectionner' }).check(); // only what the search shows
  await page.getByRole('button', { name: 'Rejeter', exact: true }).click();
  await expect(page.getByText('2 produit(s) rejeté(s)')).toBeVisible();
  await open('Rejetés');
  await expect(lot).toHaveCount(2);
});

test('R-SHOP-05..07: the aisle of the product, a ticked consumable at once, a product picked among mine', async ({
  page,
}) => {
  await login(page);
  const make = async (name: string, status: string) => {
    const p = await (
      await page.request.post('/api/products', { data: { name, brand: 'Marque e2e' } })
    ).json();
    const r = await page.request.put(`/api/products/${p.id}`, { data: { ...p, section: 'Hygiène', status } });
    expect(r.ok()).toBe(true);
  };
  await make('Savon choisi', 'approved');
  await make('Savon à juger', '');
  await make('Savon rejeté', 'rejected');
  await page.request.post('/api/weeks/by-date/2028-06-06', { data: {} });
  await page.goto('/courses?start=2028-06-06');
  const field = page.getByRole('combobox', { name: 'Ajouter un produit' });
  const rows = page.getByTestId('pick-list').getByRole('listitem');
  await field.fill('savon marque');
  await expect(rows).toHaveCount(2); // never a rejected one
  await rows.getByRole('button', { name: 'Ajouter à la liste : Savon choisi' }).click();
  const more = rows.getByRole('button', { name: 'Un paquet de plus : Savon choisi' });
  await more.click(); // the window stays; several taps in a row count
  await more.click();
  await expect(rows.getByTestId('packs')).toHaveText('3');
  await shot(page, 'pick');
  await page.keyboard.press('Escape');
  await expect(rows).toHaveCount(0);
  const row = page.getByRole('row').filter({ has: page.locator('input[value="Savon choisi"]') });
  await expect(row.getByRole('combobox', { name: 'Catégorie' })).toHaveValue('Hygiène');
  await expect(row.getByRole('textbox', { name: 'Quantité' })).toHaveValue('3');
  await expect(row.getByText('3 × Savon choisi')).toBeVisible();
  // The keyboard: down to a product, or straight to « Enter » for the text as it is.
  await field.fill('savon');
  await field.press('ArrowDown');
  await field.press('Enter');
  await expect(rows.getByTestId('packs').first()).toBeVisible();
  await field.fill('savon du voyage');
  await expect(page.getByRole('button', { name: 'Ajouter « savon du voyage » tel quel' })).toBeVisible();
  await field.press('Enter');
  await expect(page.locator('input[value="savon du voyage"]')).toBeVisible();
  await expect(field).toHaveValue('');

  const box = page.getByRole('checkbox', { name: 'Lessive' });
  const soap = page.locator('input[value="Lessive"]');
  await box.click();
  await expect(box).toBeChecked();
  await expect(soap).toBeVisible(); // no need to make the list again
  await shot(page, 'list');
  await box.click();
  await expect(box).not.toBeChecked();
  await box.click(); // again, before the server has answered: the last click decides
  await expect(box).toBeChecked();
  await page.waitForLoadState('networkidle');
  await expect(box).toBeChecked();
  await expect(soap).toBeVisible();
  await box.click();
  await expect(soap).toHaveCount(0);
  await expect(box).not.toBeChecked();
});

test('R-LAST-07, R-CLEAN-02: the need a product meets, how often it is bought, and its checks', async ({
  page,
}) => {
  await login(page);
  const make = async (name: string, more = {}) => {
    const data = { name, section: 'Hygiène', ...more };
    const p = await (await page.request.post('/api/products', { data })).json();
    const r = await page.request.put(`/api/products/${p.id}`, { data });
    expect(r.ok()).toBe(true);
  };
  await make('Dentifrice bleu', { group: 'Dentifrice e2e' });
  await make('Dentifrice vert');
  const open = async (name: string) => {
    await page.goto('/produits');
    await page.getByRole('searchbox').first().fill(name);
    await page.getByRole('button', { name }).click();
    return page.getByRole('dialog', { name });
  };
  let card = await open('Dentifrice vert');
  await expect(card.getByText('Pas encore vérifiée.')).toBeVisible();
  await card.getByLabel('Produits équivalents').fill('dentif');
  await card.getByRole('option', { name: 'Dentifrice e2e' }).click();
  await expect(card.getByText('Compté avec 1 produit(s) : Dentifrice bleu')).toBeVisible();
  await card.getByLabel('Racheté tous les … jours').fill('30');
  await shot(page, 'often');
  await card.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(card).toHaveCount(0);

  card = await open('Dentifrice bleu'); // written once, for both
  const days = card.getByLabel('Racheté tous les … jours');
  await expect(days).toHaveValue('30');
  await card.getByRole('button', { name: "Revenir à l'automatique" }).click();
  await expect(days).toHaveValue('');
  await card.getByLabel(/^Ce produit précisément/).check();
  await card.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(card).toHaveCount(0);

  await page.goto('/produits?tab=review');
  await page.getByRole('button', { name: /^Relire les fiches/ }).click();
  await expect(page.getByTestId('product-run')).toContainText('Dernière relecture');
  card = await open('Dentifrice bleu');
  await expect(card.getByTestId('checks')).toContainText('Conforme');
  await expect(card.getByTestId('checks').getByRole('link')).toHaveText('recettes.example.test');
  await shot(page, 'checks');
});
