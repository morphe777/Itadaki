import { expect, type Page, test } from '@playwright/test';
import { login } from './helpers';

const post = async (page: Page, url: string, data: object) => {
  const r = await page.request.post(`/api${url}`, { data });
  expect(r.ok()).toBe(true);
  return r.json();
};

/** A past week with one dish on a meal, rated. */
async function rated(page: Page, dish: object, rating: string) {
  let week = await post(page, '/weeks/by-date/2026-01-06', {});
  week = await post(page, `/weeks/${week.id}/proposals`, dish);
  const p = week.proposals.reduce((a: { id: number }, b: { id: number }) => (a.id > b.id ? a : b));
  const slot = week.slots.find((s: { covered: boolean; proposal_id: null }) => s.covered && !s.proposal_id);
  const url = `/api/weeks/${week.id}/slots/${slot.id}`;
  await page.request.patch(url, { data: { proposal_id: p.id } });
  expect((await page.request.put(`${url}/rating`, { data: { rating, comment: '' } })).ok()).toBe(true);
}

test('a meal outside tracking never creates a recipe, even from the search of a recipe', async ({ page }) => {
  await login(page);
  const count = async () => (await (await page.request.get('/api/recipes')).json()).length;
  const before = await count();
  await page.goto('/?start=2027-07-06');
  const cell = page.locator('[data-free]').first();
  const slot = page.getByTestId((await cell.getAttribute('data-testid')) ?? '');
  await slot.getByRole('button', { name: 'Choisir ou glisser un plat' }).click();
  await page.getByRole('textbox', { name: 'Ajouter' }).fill('Noël chez mamie');
  await expect(page.getByRole('button', { name: /Créer la recette/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Noter « Noël chez mamie » en repas hors suivi' }).click();
  await expect(slot).toContainText('Noël chez mamie');
  await expect(slot.getByTestId('placed')).toHaveCount(0);
  expect(await count()).toBe(before);
});

test('recipes: filters add up, thumbnails kept from one tab to the other, failed ones only when asked for', async ({
  page,
}) => {
  await login(page);
  const base = { status: 'again', tags: ['Filtre'], prep_minutes: 10, effort: 'simple' };
  await post(page, '/recipes', { ...base, name: 'Soba filtre', country: 'JP' });
  await post(page, '/recipes', { ...base, name: 'Ragoût filtre', country: 'JP', prep_minutes: 80 });
  await post(page, '/recipes', { ...base, name: 'Quiche filtre', country: 'FR' });
  await post(page, '/recipes', { ...base, name: 'Raté filtre', country: 'FR', status: 'failed' });
  await page.goto('/recettes');
  await page.getByLabel('Tag', { exact: true }).selectOption('Filtre');
  await expect(page.getByTestId('dish-count')).toHaveText('3 plats');
  await page.getByLabel('Pays', { exact: true }).selectOption('JP');
  await page.getByLabel('Temps max').selectOption('30');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr')).toContainText('Soba filtre');
  await page.getByRole('button', { name: 'Vue vignettes' }).click();
  await expect(page.getByTestId('dish-card')).toHaveCount(1); // same filters in both views
  await page.getByRole('button', { name: 'Effacer les filtres' }).click();
  await expect(page.getByTestId('dish-card').filter({ hasText: 'Raté filtre' })).toHaveCount(0);
  await page.getByLabel('Statut', { exact: true }).selectOption({ label: 'Plus jamais' });
  await expect(page.getByTestId('dish-card').filter({ hasText: 'Raté filtre' })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('dish-card').first()).toBeVisible(); // the view is kept
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/recipes-cards.png` });
  await page.getByRole('button', { name: 'Vue tableau' }).click();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/recipes-table.png` });
});

test('R-PLACE-07: add to my week, from the table and from a thumbnail, once', async ({ page }) => {
  await login(page);
  await post(page, '/recipes', { name: 'Curry semaine e2e', status: 'again' });
  await page.goto('/recettes');
  await page.getByRole('row', { name: /Curry semaine e2e/ }).click({ button: 'right' });
  const menu = page.getByTestId('dish-menu');
  await expect(menu.getByRole('menuitem', { name: /à préparer/ })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/add-to-week.png` });
  await menu.getByRole('menuitem', { name: /la suivante/ }).click();
  await expect(page.getByText(/« Curry semaine e2e » attend dans « À placer »/)).toBeVisible();
  // The same dish twice in the same week is refused.
  await page.getByRole('button', { name: 'Vue vignettes' }).click();
  await page.getByRole('button', { name: 'Ajouter Curry semaine e2e à ma semaine' }).click();
  await page.getByRole('menuitem', { name: /la suivante/ }).click();
  await expect(page.getByText('Ce plat est déjà dans cette semaine.')).toBeVisible();
  const { start_date } = await (await page.request.get('/api/weeks/current')).json();
  const next = new Date(Date.parse(start_date) + 7 * 86400_000).toISOString().slice(0, 10);
  await page.goto(`/?start=${next}`);
  await page.getByRole('tab', { name: /À placer · 1/ }).click();
  await expect(page.getByTestId('proposal').filter({ hasText: 'Curry semaine e2e' })).toBeVisible();
});

test('R-PLACE-07: a discovery is added to the week from its own window', async ({ page }) => {
  await login(page);
  await post(page, '/recipes', { name: 'Nouveauté e2e', status: 'discovery' });
  await page.goto('/recettes?tab=discoveries');
  // R-DISC-15: the day it was found, in the table and on the thumbnail; the column sorts.
  const date = /\d{2}\/\d{2}\/\d{4}/;
  await expect(page.getByRole('columnheader', { name: 'Trouvée' })).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'Nouveauté e2e' });
  await expect(row.getByRole('cell', { name: date })).toHaveCount(2); // found, updated
  await page.getByRole('button', { name: 'Vue vignettes' }).click();
  await expect(page.getByTestId('dish-card').filter({ hasText: 'Nouveauté e2e' })).toContainText(
    /Découverte le \d{2}\/\d{2}\/\d{4}/,
  );
  await page.getByRole('button', { name: 'Vue tableau' }).click();
  await page.getByRole('button', { name: 'Nouveauté e2e', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Nouveauté e2e' });
  await dialog.getByRole('button', { name: 'Ajouter à ma semaine' }).click();
  await page.getByRole('menuitem', { name: /la suivante/ }).click();
  await expect(page.getByText(/« Nouveauté e2e » attend dans « À placer »/)).toBeVisible();
});

test('R-PLATE-04: a plate rated « à refaire » is in the tab « Assiettes », changed, then forgotten', async ({
  page,
}) => {
  await login(page);
  const add = (name: string, category: string) => post(page, '/components', { name, category });
  const cod = await add('Zébu e2e', 'protein');
  await add('Agneau e2e', 'protein');
  await add('Épaule e2e', 'protein');
  const rice = await add('Riz e2e', 'starch');
  await rated(page, { component_ids: [cod.id, rice.id] }, 'again');
  await page.goto('/recettes?tab=plates');
  await page.getByRole('button', { name: 'Zébu e2e + Riz e2e' }).click();
  const dialog = page.getByRole('dialog', { name: "Modifier l'assiette" });
  // The components of a list are in alphabetical order, É with E.
  await expect(dialog.getByLabel('Protéine')).toContainText('Zébu e2e'); // the list is loaded
  const names = (await dialog.getByLabel('Protéine').locator('option').allTextContents()).slice(1);
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'fr')));
  expect(names.indexOf('Épaule e2e')).toBeLessThan(names.indexOf('Zébu e2e'));
  await dialog
    .locator('input[type="file"]')
    .setInputFiles(new URL('./fixtures/dish.png', import.meta.url).pathname);
  await expect(dialog.getByRole('button', { name: 'Changer la photo' })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/plate.png` });
  await dialog.getByLabel('Protéine').selectOption({ label: 'Agneau e2e' });
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  const row = page.getByRole('row', { name: /Agneau e2e \+ Riz e2e/ });
  await expect(row.locator('img[src^="/api/photos/"]')).toBeVisible();
  await row.click();
  await dialog.getByRole('button', { name: 'Oublier' }).click();
  await page
    .getByRole('dialog', { name: /Supprimer/ })
    .getByRole('button', { name: 'Supprimer' })
    .click();
  await expect(row).toHaveCount(0);
});

test('R-DISH-01: a recipe without a side is said when it is saved, never blocked', async ({ page }) => {
  await login(page);
  await page.goto('/recettes');
  await page.getByRole('button', { name: 'Nouvelle recette' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Aide : Nom' }).hover();
  await expect(page.locator('[data-tip]').getByText(/poulet basquaise et riz/)).toBeVisible();
  await page.mouse.move(0, 0);
  await dialog.getByLabel('Nom').first().fill('Rôti seul e2e');
  await dialog.getByRole('button', { name: 'Ajouter un ingrédient' }).click();
  await dialog.getByLabel('Ingrédient', { exact: true }).last().fill('Rôti de porc');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText(/« Rôti seul e2e » : ni féculent ni légume/)).toBeVisible();
  await expect(dialog).toBeHidden();
});

test('R-WEEK-10: a fixed meal is freed for one week from the table, then put back', async ({ page }) => {
  await login(page);
  const config = await (await page.request.get('/api/config')).json();
  const typical = config.typical_week.map((s: { key: string }) =>
    s.key === 'wed-dinner' ? { ...s, covered: true, fixed: 'Raviolis e2e', fixed_seasons: [] } : s,
  );
  const saved = await page.request.put('/api/config', { data: { ...config, typical_week: typical } });
  expect(saved.ok()).toBe(true);
  const cell = page.locator('[data-drop]').filter({ hasText: 'Raviolis e2e' });
  await page.goto('/?start=2027-08-03');
  const slot = page.getByTestId((await cell.getAttribute('data-testid')) ?? '');
  await slot.getByRole('button', { name: 'Libérer ce repas cette semaine' }).click();
  await expect(slot.getByRole('button', { name: 'Choisir ou glisser un plat' })).toBeVisible();
  await page.goto('/?start=2027-08-10');
  await expect(cell).toBeVisible(); // the other weeks keep it
  await page.goto('/?start=2027-08-03');
  await slot.hover();
  await slot.getByTestId('slot-menu').click();
  await page.getByRole('menuitem', { name: 'Remettre « Raviolis e2e »' }).click();
  await expect(slot).toContainText('Raviolis e2e');
  await page.request.put('/api/config', { data: config });
});
