import { expect, type Page, test } from '@playwright/test';
import { login } from './helpers';

const post = async (page: Page, url: string, data: object = {}) => {
  const r = await page.request.post(`/api${url}`, { data });
  expect(r.ok()).toBe(true);
  return r.json();
};
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};
/** A week with one recipe on its first free meal. */
async function placed(page: Page, start: string, recipe_id: number) {
  let week = await post(page, `/weeks/by-date/${start}`);
  week = await post(page, `/weeks/${week.id}/proposals`, { recipe_id });
  const p = week.proposals.find((x: { recipe_id: number }) => x.recipe_id === recipe_id);
  const slot = week.slots.find((s: { covered: boolean; fixed: string }) => s.covered && !s.fixed);
  await page.request.patch(`/api/weeks/${week.id}/slots/${slot.id}`, { data: { proposal_id: p.id } });
  return `slot-${slot.position}`;
}

test('R-UNIT-01, R-TAG-01: the recipe form names its columns, refuses an unknown unit, offers the known tags', async ({
  page,
}) => {
  await login(page);
  await post(page, '/recipes', { name: 'Déjà étiquetée', tags: ['Réconfortant e2e'] });
  await page.goto('/recettes');
  await page.getByRole('button', { name: 'Nouvelle recette' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nom', { exact: true }).fill('Soupe unités e2e');
  await dialog.getByRole('button', { name: 'Ajouter un ingrédient' }).click();
  // R-CARD-05: an empty line says what goes where.
  await expect(dialog.getByRole('textbox', { name: 'Ingrédient', exact: true })).toBeFocused();
  await expect(dialog.getByPlaceholder('précision')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Ingrédient', exact: true }).fill('Miel');
  await dialog.getByLabel('Quantité', { exact: true }).fill('2');
  const unit = dialog.getByRole('combobox', { name: 'Unité' });
  // Left with an unknown unit: refused, and not saved.
  await unit.fill('botte');
  await dialog.getByRole('tab', { name: 'Notes' }).click();
  await expect(dialog.getByRole('alert')).toContainText("« botte » n'est pas dans la liste");
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dialog).toBeVisible();
  // A former spelling: the right one is a click away.
  await unit.fill('c a s');
  await dialog.getByRole('tab', { name: 'Notes' }).click();
  await shot(page, 'unit-refused');
  await dialog.getByRole('button', { name: /mettre « c. à s. »/ }).click();
  await expect(unit).toHaveValue('c. à s.');
  // Completed while typing.
  await unit.fill('gou');
  await expect(dialog.getByRole('listbox').getByRole('option')).toHaveText(['gousse']);
  await unit.press('Tab');
  await expect(unit).toHaveValue('gousse');
  // Typed in full, it stays what was typed (« kg » is not the first of the list).
  await unit.fill('kg');
  await unit.press('Tab');
  await expect(unit).toHaveValue('kg');
  await unit.fill('gousse');
  // Tags: one in use, taken in the list; one typed, kept when the field is left.
  await dialog.getByRole('button', { name: 'Tag', exact: true }).click();
  const tags = dialog.getByRole('combobox', { name: 'Ajouter un tag' });
  await tags.fill('reconf');
  await shot(page, 'tags-offered');
  await page.getByRole('option', { name: 'Réconfortant e2e' }).click();
  await expect(dialog.getByText('Réconfortant e2e')).toBeVisible();
  await tags.fill('fait MAISON');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dialog).toHaveCount(0);
  const saved = (await (await page.request.get('/api/recipes?q=unités')).json())[0];
  expect(saved.tags).toEqual(['Réconfortant e2e', 'Fait maison']);
  expect(saved.ingredients[0]).toMatchObject({ name: 'Miel', quantity: 2, unit: 'gousse' });
});

test('a component has the same ingredient lines and tags as a recipe', async ({ page }) => {
  await login(page);
  await page.goto('/recettes?tab=components');
  await page.getByRole('button', { name: 'Nouveau composant' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nom', { exact: true }).fill('Purée e2e');
  await dialog.getByRole('combobox', { name: 'Ajouter un tag' }).fill('doux');
  await dialog.getByRole('button', { name: 'Ajouter un ingrédient' }).click();
  await dialog.getByRole('textbox', { name: 'Ingrédient', exact: true }).fill('Pomme de terre');
  await dialog.getByLabel('Quantité', { exact: true }).fill('0,2');
  await dialog.getByRole('combobox', { name: 'Unité' }).fill('kg');
  await shot(page, 'component-form');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dialog).toHaveCount(0);
  const all = await (await page.request.get('/api/components')).json();
  const saved = all.find((c: { name: string }) => c.name === 'Purée e2e');
  expect(saved.tags).toEqual(['Doux']);
  expect(saved.ingredients[0]).toMatchObject({ quantity_per_person: 0.2, unit: 'kg' });
});

test('recipes: search, filters and buttons hold on one line', async ({ page }) => {
  await login(page);
  // Every filter is there: countries, statuses, tags, equipment.
  const dish = { country: 'JP', tags: ['Barre e2e'], equipment: ['Wok'], prep_minutes: 10, effort: 'simple' };
  for (const status of ['again', 'improve'])
    await post(page, '/recipes', { ...dish, name: `Barre ${status} e2e`, status });
  await page.goto('/recettes');
  const bar = page.getByTestId('filters');
  await expect(bar.getByLabel('Rechercher (nom, tag, ingrédient)')).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Nouvelle recette' })).toBeVisible();
  await expect(bar.getByRole('combobox')).toHaveCount(6);
  await page.getByLabel('Temps max').selectOption('90'); // with the button that clears the filters
  await shot(page, 'recipes-bar');
  expect((await bar.boundingBox())?.height).toBeLessThan(44);
});

test('R-DISC-13: a right click deletes a recipe, after a question', async ({ page }) => {
  await login(page);
  await post(page, '/recipes', { name: 'À supprimer e2e', status: 'again' });
  await post(page, '/recipes', { name: 'Découverte à supprimer e2e' });
  await page.goto('/recettes');
  const remove = async (name: string) => {
    await page.getByRole('row', { name }).click({ button: 'right' });
    await page.getByTestId('dish-menu').getByRole('menuitem', { name: 'Supprimer' }).click();
    const ask = page.getByRole('dialog', { name: 'Supprimer' });
    await expect(ask).toContainText('pourra la retrouver');
    await ask.getByRole('button', { name: 'Supprimer' }).click();
    await expect(page.getByRole('row', { name })).toHaveCount(0);
  };
  await remove('À supprimer e2e');
  await page.getByRole('tab', { name: 'Découvertes' }).click();
  await page.getByRole('row', { name: 'Découverte à supprimer e2e' }).click({ button: 'right' });
  await expect(page.getByTestId('dish-menu').getByRole('menuitem', { name: 'Rejeter' })).toBeVisible();
  await shot(page, 'discovery-menu');
  await page.keyboard.press('Escape');
  await remove('Découverte à supprimer e2e');
});

test('R-TAG-02: tags that look alike are merged in Administration', async ({ page }) => {
  await login(page);
  await post(page, '/recipes', { name: 'Chapon e2e', tags: ['Fête e2e'] });
  await post(page, '/recipes', { name: 'Bûche e2e', tags: ['Fêtes e2e'] });
  await post(page, '/recipes', { name: 'Dinde e2e', tags: ['Fêtes e2e'] });
  await page.goto('/administration');
  await page.getByRole('button', { name: 'Chercher les tags qui se ressemblent' }).click();
  const group = page.getByTestId('tag-group').filter({ hasText: 'Fête' });
  await expect(group.getByRole('radio', { name: /^Fêtes e2e/ })).toBeChecked(); // the most used
  await group.getByRole('radio', { name: /^Fête e2e/ }).check();
  await expect(group).toContainText('Plats modifiés (2) : Bûche e2e, Dinde e2e');
  await group.scrollIntoViewIfNeeded();
  await shot(page, 'tag-merge');
  await group.getByRole('button', { name: 'Fusionner' }).click();
  await expect(group).toHaveCount(0);
  const names = (await (await page.request.get('/api/tags')).json()).map((x: { name: string }) => x.name);
  expect(names).toContain('Fête e2e');
  expect(names).not.toContain('Fêtes e2e');
});

test('R-DESC-01: a dish shows what it is under the pointer, and the three dots stay in the middle', async ({
  page,
}) => {
  await login(page);
  const { id } = await post(page, '/recipes', {
    name: 'Katsu curry e2e',
    status: 'again',
    country: 'JP',
    description: 'Porc pané et frit, sauce curry douce, riz.',
    prep_minutes: 30,
  });
  const start = '2027-09-07';
  const meal = page.getByTestId(await placed(page, start, id));
  await page.goto(`/?start=${start}`);
  await expect(meal.getByTestId('placed')).toContainText('Katsu curry e2e');
  await meal.getByTestId('preview-anchor').hover();
  const preview = page.getByTestId('dish-preview');
  await expect(preview).toContainText('Porc pané et frit, sauce curry douce, riz.');
  await expect(preview).toContainText('30 min');
  await shot(page, 'preview');
  await page.mouse.move(5, 5);
  await expect(preview).toHaveCount(0);
  // Every meal of the week, whatever is in it: the dots are at half its height.
  for (const cell of await page.locator('[data-testid^="slot-"][data-drop]').all()) {
    const [box, dots] = [await cell.boundingBox(), await cell.getByTestId('slot-menu').boundingBox()];
    if (!box || !dots) throw new Error('not laid out');
    expect(Math.abs(dots.y + dots.height / 2 - (box.y + box.height / 2))).toBeLessThan(2);
  }
});

test.describe('on a tablet', () => {
  test.use({ hasTouch: true });
  test('R-DESC-01: a tap on the photo shows the preview', async ({ page }) => {
    await login(page);
    const { id } = await post(page, '/recipes', {
      name: 'Tapé e2e',
      status: 'again',
      description: 'Un descriptif.',
    });
    const meal = page.getByTestId(await placed(page, '2027-09-14', id));
    await page.goto('/?start=2027-09-14');
    await meal.getByTestId('preview-anchor').tap();
    await expect(page.getByTestId('dish-preview')).toContainText('Un descriptif.');
  });
});

test('R-STEPS-01: the steps are proposed in the form, asked before replacing, saved with it', async ({
  page,
}) => {
  await login(page);
  await page.goto('/recettes');
  await page.getByRole('button', { name: 'Nouvelle recette' }).click();
  const dialog = page.getByRole('dialog').first();
  const propose = dialog.getByRole('button', { name: 'Proposer les étapes' });
  await expect(propose).toBeDisabled(); // no name yet
  await dialog.getByLabel('Nom', { exact: true }).fill('Dahl étapes e2e');
  await dialog.getByRole('button', { name: 'Ajouter un ingrédient' }).click();
  await dialog.getByRole('textbox', { name: 'Ingrédient', exact: true }).fill('Lentilles');
  await propose.click();
  const steps = dialog.getByLabel('Étapes (une par ligne)');
  const text = 'Préparer : Lentilles.\nCuire 20 min à feu doux.\nServir.';
  await expect(steps).toHaveValue(text);
  await shot(page, 'steps');
  await steps.fill('Ma façon.');
  await propose.click();
  const ask = page.getByRole('dialog', { name: 'Proposer les étapes' });
  await ask.getByRole('button', { name: 'Annuler' }).click();
  await expect(steps).toHaveValue('Ma façon.');
  await propose.click();
  await ask.getByRole('button', { name: 'Remplacer' }).click();
  await expect(steps).toHaveValue(text);
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dialog).toBeHidden();
  const all = await (await page.request.get('/api/recipes')).json();
  const saved = all.find((r: { name: string }) => r.name === 'Dahl étapes e2e');
  expect(saved.steps).toEqual(text.split('\n'));
});
