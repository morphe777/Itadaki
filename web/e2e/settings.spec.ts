import { expect, test } from '@playwright/test';
import { chooseStatus, login } from './helpers';

test('R-VERSION-02: a new version takes what is on screen; a version being typed is saved with the recipe', async ({
  page,
}) => {
  await login(page);
  await page.getByRole('navigation').getByRole('link', { name: 'Recettes', exact: true }).click();
  await page.getByRole('button', { name: 'Nouvelle recette' }).first().click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nom').first().fill('Riz version e2e');
  await chooseStatus(page, dialog, 'À refaire');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await page.getByRole('button', { name: 'Riz version e2e' }).click();
  dialog = page.getByRole('dialog', { name: 'Riz version e2e' });
  await dialog.getByRole('button', { name: 'Ajouter un ingrédient' }).click();
  await dialog.getByRole('textbox', { name: 'Ingrédient', exact: true }).fill('Riz');
  await dialog.getByLabel('Quantité').fill('200');
  await dialog.getByRole('button', { name: 'Versions' }).click();
  await page.getByRole('menuitem', { name: 'Nouvelle version' }).click(); // the recipe was not saved by hand
  const versions = page.getByRole('dialog', { name: 'Riz version e2e, Version 2' });
  await expect(versions.getByLabel('Quantité')).toHaveValue('200');
  await versions.getByLabel('Quantité').fill('150');
  await page.mouse.click(10, 450); // outside its window: saves and closes it, the card stays
  await expect(versions).toBeHidden();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Versions' }).click();
  await page.getByRole('menuitem', { name: /^Version 2/ }).click();
  await expect(versions.getByTestId('version-changes')).toContainText('Riz 200 pièce → 150 pièce');
});

test('R-REVIEW-01: the AI reads a recipe again; something wrong gives a version, the main recipe stays', async ({
  page,
}) => {
  await login(page);
  await page.goto('/recettes');
  await page.getByRole('button', { name: 'Nouvelle recette' }).first().click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nom').first().fill('Dahl relu e2e');
  await chooseStatus(page, dialog, 'À refaire');
  await dialog.getByRole('button', { name: 'Ajouter un ingrédient' }).click();
  await dialog.getByRole('textbox', { name: 'Ingrédient', exact: true }).fill('Lentilles');
  await dialog.getByLabel('Quantité').fill('300');
  await dialog.getByLabel('Unité').fill('g');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await page.getByRole('button', { name: 'Dahl relu e2e' }).click();
  dialog = page.getByRole('dialog', { name: 'Dahl relu e2e' });
  const review = dialog.getByRole('button', { name: "Relire par l'IA" });
  await review.click();
  await expect(page.getByText("L'IA ne voit rien à corriger.")).toBeVisible();
  const unread = dialog.getByTestId('versions-unread');
  await expect(unread).toHaveCount(0);
  await dialog.getByLabel('Quantité').fill('3000'); // not saved by hand: what is on screen is read
  await review.click();
  // R-VERSION-03: it waits among the versions, counted until it is opened.
  await expect(dialog.getByRole('status')).toContainText('version 2');
  await expect(unread).toHaveText('1');
  await dialog.getByRole('button', { name: /^Versions/ }).click();
  await page.getByRole('menuitem', { name: /^Version 2/ }).click();
  const versions = page.getByRole('dialog', { name: 'Dahl relu e2e, Version 2' });
  await expect(unread).toHaveCount(0);
  await expect(versions.getByTestId('version-changes')).toContainText('Lentilles 3000 g → 300 g');
  await expect(versions.getByLabel('Commentaire')).toHaveValue(/Relecture par l'IA[\s\S]*c'est trop/);
  await expect(dialog.getByLabel('Quantité').first()).toHaveValue('3000');
});

test('R-COMP-01: several components moved to another category, then deleted', async ({ page }) => {
  await login(page);
  await page.goto('/recettes?tab=components');
  const add = async (name: string) => {
    await page.getByRole('button', { name: 'Nouveau composant' }).click();
    await page.getByRole('dialog').getByLabel('Nom').first().fill(name);
    await page
      .getByRole('dialog')
      .getByLabel(/^Temps/)
      .fill('25');
    await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByLabel(`Sélectionner ${name}`).check();
  };
  await add('Bloc e2e un');
  await page.getByLabel('Sélectionner Bloc e2e un').uncheck();
  await add('Bloc e2e deux');
  await page.getByLabel('Sélectionner Bloc e2e un').check();
  await expect(page.getByText('2 sélectionnés')).toBeVisible();
  // The times are centred under the title of their column (the text itself, not its box).
  const middle = (el: Element) => {
    const range = document.createRange();
    range.selectNodeContents(el.querySelector('button')?.firstChild ?? el);
    const box = range.getBoundingClientRect();
    return box.x + box.width / 2;
  };
  const title = await page.getByRole('columnheader', { name: /^Temps/ }).evaluate(middle);
  const value = await page.getByRole('cell', { name: '25', exact: true }).first().evaluate(middle);
  expect(Math.abs(title - value)).toBeLessThan(1.5);
  await page.getByLabel('Changer de catégorie…').selectOption({ label: 'Sauce' });
  await expect(page.getByRole('row', { name: /Bloc e2e un/ })).toContainText('Sauce');
  const before = await page.getByRole('row').count();
  await page.getByLabel('Sélectionner Bloc e2e un').check();
  await page.getByLabel('Sélectionner Bloc e2e deux').check();
  await page.getByRole('button', { name: 'Supprimer', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Supprimer 2 composants ?' })
    .or(page.getByRole('dialog').filter({ hasText: 'Supprimer 2 composants ?' }))
    .first()
    .getByRole('button', { name: 'Supprimer' })
    .click();
  await expect(page.getByRole('row')).toHaveCount(before - 2);
});

test('R-COMP-01: the components are searched; only what is seen is ticked', async ({ page }) => {
  await login(page);
  const r = await page.request.post('/api/components', {
    data: {
      name: 'Purée cherchée',
      category: 'starch',
      preparation: '',
      tags: ['douceur'],
      ingredients: [{ name: 'Céleri cherché', quantity_per_person: 100, unit: 'g' }],
    },
  });
  expect(r.ok()).toBe(true);
  await page.goto('/recettes?tab=components');
  const search = page.getByRole('searchbox', { name: /Rechercher/ });
  const row = page.getByRole('row', { name: /Purée cherchée/ });
  await search.fill('celeri douceur'); // an ingredient and a tag, without accents
  await expect(row).toBeVisible();
  await expect(page.getByText('1 composant(s)')).toBeVisible();
  await page.getByLabel('Sélectionner Purée cherchée').check();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/components.png` });
  await search.fill('introuvable');
  await expect(page.getByText('Aucun composant ne correspond.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Supprimer', exact: true })).toHaveCount(0);
});

test('R-DISC-08..10: keywords and exclusions of a search, the combinations tried are shown', async ({
  page,
}) => {
  await login(page);
  await page.goto('/recettes?tab=discoveries');
  const card = page.getByTestId('discovery-card');
  await card.getByLabel('Nouvelles recettes').fill('1');
  const keywords = card.getByRole('textbox', { name: 'Ex. : poulet, airfryer' });
  await expect(keywords).toBeHidden(); // an advanced search
  await card.getByRole('button', { name: 'Avancé', exact: true }).click();
  await keywords.fill('poulet');
  await keywords.press('Enter');
  // R-DISC-11: corrected, said, undone, then corrected again in the word typed but not added.
  await keywords.fill('wokfrayer');
  await keywords.press('Enter');
  await expect(card.getByText('« wokfrayer » corrigé en « wokfryer ».')).toBeVisible();
  await card.getByRole('button', { name: 'Annuler' }).click();
  await card.getByRole('button', { name: 'Retirer « wokfrayer »' }).click();
  // The tags stay on the line of the field: both fields keep the same height.
  const height = async (name: string) =>
    (await card.getByRole('textbox', { name }).locator('..').boundingBox())?.height;
  expect(await height('Ex. : poulet, airfryer')).toBe(await height('Ex. : mexicain, champignon'));
  await keywords.fill('airfrayer'); // typed, not added: it counts too
  await card.getByRole('textbox', { name: 'Ex. : mexicain, champignon' }).fill('mexicain');
  // Folded again, the words still count, and the button says so.
  await card.getByRole('button', { name: 'Avancé (3)' }).click();
  await expect(keywords).toBeHidden();
  await card.getByRole('button', { name: 'Chercher maintenant' }).click();
  await expect(page.getByText('Dernière recherche : 1 trouvées sur 1 demandées.')).toBeVisible();
  await card.getByRole('button', { name: 'Avancé (3)' }).click();
  await expect(card.getByRole('button', { name: 'Retirer « airfryer »' })).toBeVisible();
  await card.getByRole('button', { name: 'Détail de la recherche' }).click();
  const tried = page.getByRole('list', { name: 'Mots-clés essayés' });
  await expect(tried.getByText('poulet').first()).toBeVisible();
  await expect(tried.getByText('1 trouvée(s) sur 1 essayée(s)')).toBeVisible();
});

test('administration: two tabs, unsaved changes kept from one to the other, a link opens the right one', async ({
  page,
}) => {
  await login(page);
  await page.getByRole('link', { name: 'Administration' }).click();
  await expect(page.getByRole('heading', { name: 'Convives' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Jetons' })).toHaveCount(0);
  // The tabs are at the same place as in Recipes: far right, on the line of the title.
  const right = async () => {
    const box = await page.getByRole('tablist').boundingBox();
    return box && [Math.round(box.x + box.width), Math.round(box.y)];
  };
  const here = await right();
  await page.goto('/recettes');
  await page.getByRole('tablist').waitFor();
  expect(await right()).toEqual(here);
  await page.goto('/administration');
  await page.getByLabel('Ville').fill('Testville');
  await page.getByLabel('Nouvel équipement').fill('airFRYER xl'); // R-EQUIP-06
  await page.getByLabel('Nouvel équipement').press('Enter');
  await expect(page.getByRole('button', { name: 'Retirer « Airfryer xl »' })).toBeVisible();
  await page.getByRole('tab', { name: 'Technique' }).click();
  await expect(page.getByRole('heading', { name: 'Jetons' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Convives' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Maison' }).click();
  await expect(page.getByLabel('Ville')).toHaveValue('Testville');
  await page.getByRole('button', { name: 'Annuler' }).click();
  await page.goto('/administration#notifications');
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeInViewport();
});

test('R-DISC-12: a search going on shows the recipes found, the step, the dish and the last ones tried', async ({
  page,
}) => {
  await login(page);
  const real = await (await page.request.get('/api/discoveries')).json();
  const run = {
    id: 99,
    status: 'running',
    trigger: 'manual',
    requested: 5,
    added: 2,
    tried: 3,
    step: 'write',
    current: 'Poulet karaage au airfryer',
    current_words: ['poulet', 'airfryer'],
    log: [
      { title: 'Dakgalbi', result: 'ready', reason: '' },
      { title: 'Jus vert', result: 'discarded', reason: 'demande « Centrifugeuse »' },
      { title: 'Gyudon aux poireaux', name: 'Gyudon', result: 'ready', reason: '' },
    ],
    combos: [],
    error: '',
    started_at: new Date(Date.now() - 65_000).toISOString(),
  };
  await page.route('**/api/discoveries', (r) => r.fulfill({ json: { ...real, run } })); // the fake AI is too fast
  await page.goto('/recettes?tab=discoveries');
  const card = page.getByTestId('discovery-progress');
  await expect(card.getByRole('status')).toHaveText('2/ 5 recettes trouvées');
  await expect(card.locator('[aria-current=step]')).toHaveText('Recette');
  await expect(card.getByText('Poulet karaage au airfryer')).toBeVisible();
  await expect(card.getByText('airfryer', { exact: true })).toBeVisible(); // its keywords
  await expect(card.getByText('plat 4, 15 essais au plus')).toBeVisible();
  await expect(card.getByRole('list', { name: 'Derniers plats essayés' }).getByRole('listitem')).toHaveCount(
    3,
  );
});

test('R-DIALOG-01: a click outside closes any window, and saves only what was changed', async ({ page }) => {
  await login(page);
  await page.getByTestId('week-grid').waitFor(); // opening the week is a POST: over before the listening starts
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  const dialog = page.locator('dialog[open]');
  const outside = async () => {
    await dialog.waitFor();
    await page.mouse.click(10, 450);
    await expect(dialog).toHaveCount(0);
  };
  // Nothing typed: just closed, even where a name is required.
  await page.goto('/recettes');
  await page.getByRole('button', { name: 'Nouvelle recette' }).click();
  await outside();
  await page.getByRole('button', { name: 'Importer depuis une page web' }).click();
  await dialog.getByRole('textbox').fill('https://example.test/r'); // an AI call is never started by a click outside
  await outside();
  await page.goto('/recettes?tab=components');
  await page.getByRole('button', { name: 'Nouveau composant' }).click();
  await outside();
  await page.getByRole('contentinfo').getByRole('button').first().click(); // what's new
  await outside();
  expect(writes).toEqual([]);
  // Typed: saved, then closed.
  await page.getByRole('button', { name: 'Nouveau composant' }).click();
  await dialog.getByLabel('Nom').fill('Navets dehors e2e');
  await outside();
  expect(writes).toEqual(['POST /api/components']);
  await page.getByRole('button', { name: 'Navets dehors e2e' }).click();
  await outside();
  expect(writes).toHaveLength(1); // opened, not changed: nothing sent
});

test('R-DIALOG-01: the note of a meal is saved by a click outside', async ({ page }) => {
  await login(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Options du repas' }).first().click();
  await page.getByRole('menuitem', { name: 'Repas hors suivi' }).click();
  const event = page.getByLabel('Événement (amis, famille…)');
  await expect(page.getByLabel(/^Repas hors suivi/)).toBeFocused(); // ready to type
  await event.fill('Amis e2e');
  await page.mouse.click(10, 450);
  await expect(event).toBeHidden();
  await expect(page.getByTestId('slot-0').getByText('Amis e2e')).toBeVisible();
});

test('R-ENG-02: the follow-up of the menu engine names its steps', async ({ page }) => {
  await login(page);
  const now = new Date().toISOString();
  const run = { id: 99, status: 'running', step: 'check', turn: 2, max_turns: 3, error: '', report: {} };
  await page.route(/\/api\/weeks\/by-date\//, async (r) => {
    const week = await (await r.fetch()).json();
    const last_run = {
      ...week.last_run,
      ...run,
      started_at: now,
      step_started_at: now,
      finished_at: null,
      one_meal: false,
    };
    await r.fulfill({ json: { ...week, last_run } });
  });
  await page.goto('/');
  const card = page.getByTestId('engine-card');
  await expect(card.locator('[aria-current=step]')).toHaveText('Règles');
  await expect(card.getByRole('listitem')).toHaveText(['Plats', 'Menu', 'Règles', 'Relecture']);
});

test('week: same width at noon and in the evening, every cell drawn, menu by a right click', async ({
  page,
}) => {
  await login(page);
  await page.goto('/');
  const grid = page.getByTestId('week-grid');
  const noon = await grid.getByText('Midi', { exact: true }).boundingBox();
  const evening = await grid.getByText('Soir', { exact: true }).boundingBox();
  expect(Math.abs((noon?.width ?? 0) - (evening?.width ?? 9))).toBeLessThan(1);
  const out = grid.getByTestId('out-of-week');
  await expect(out.first()).toHaveText('Hors planning');
  await expect(out.first()).toHaveCSS('border-left-width', '1px');
  // The right click opens the menu of the three dots; on another meal, the menu of that one.
  const item = page.getByRole('menuitem', { name: 'Repas hors suivi' });
  await page.getByTestId('slot-1').click({ button: 'right', position: { x: 20, y: 10 } });
  await expect(item).toBeVisible();
  await page.getByTestId('slot-2').click({ button: 'right', position: { x: 20, y: 10 }, force: true });
  await expect(item).toHaveCount(1);
  await item.click();
  await expect(page.getByLabel(/^Repas hors suivi/)).toBeFocused(); // opened: a click outside is heard
  await page.getByLabel(/^Repas hors suivi/).fill('Restes e2e');
  await page.mouse.click(10, 450);
  await expect(page.getByTestId('slot-2').getByText('Restes e2e')).toBeVisible();
});

test('R-PLACE-05: a dish dragged out of the table leaves its meal, and stays to place', async ({ page }) => {
  await login(page);
  await page.request.post('/api/recipes', { data: { name: 'Soupe dehors e2e' } });
  await page.goto('/');
  const slot = page.getByTestId('slot-1');
  await slot.getByRole('button', { name: 'Choisir ou glisser un plat' }).click();
  await page.getByRole('textbox', { name: 'Ajouter' }).fill('Soupe dehors e2e');
  await page.getByRole('button', { name: /^Soupe dehors e2e/ }).click();
  const placed = slot.getByTestId('placed');
  const drag = async (x: number, y: number) => {
    const box = await placed.boundingBox();
    if (!box) throw new Error('not visible');
    await page.mouse.move(box.x + 20, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + 30, { steps: 3 });
    await page.mouse.move(x, y, { steps: 10 });
    await page.mouse.up();
  };
  // On a cell that takes no dish, still in the table: nothing changes.
  const out = await page.getByTestId('out-of-week').first().boundingBox();
  await drag((out?.x ?? 0) + 10, (out?.y ?? 0) + 10);
  await expect(placed).toContainText('Soupe dehors e2e');
  const title = await page.getByRole('heading', { level: 1 }).boundingBox();
  await drag((title?.x ?? 0) + 10, (title?.y ?? 0) + 10);
  await expect(placed).toHaveCount(0);
  await page
    .getByRole('button', { name: /^À placer · 1/ })
    .or(page.getByRole('tab', { name: /^À placer · 1/ }))
    .click();
  await expect(page.getByText('Soupe dehors e2e').first()).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/week.png`, fullPage: true });
});

test('R-AI-01, R-SEARCH-04: providers in tables, edited in a window, saved at once', async ({ page }) => {
  await login(page);
  await page.goto('/administration');
  await page.getByLabel('Ville').fill('Brouillonville'); // not saved: must survive what the tables save
  await page.getByRole('tab', { name: 'Technique' }).click();
  const ai = page.locator('#ai');
  const dialog = page.locator('dialog[open]');
  await expect(ai.getByLabel("Clé d'API")).toHaveCount(0); // the key is in the window only
  await ai.getByRole('button', { name: 'Ajouter un fournisseur' }).click();
  await dialog.getByLabel('Nom affiché').fill('Local e2e');
  await dialog.getByLabel("Adresse de l'API").fill('https://llm.example.test/v1');
  await dialog.getByLabel("Clé d'API").fill('invented-key-4321');
  await dialog.getByLabel('Modèle', { exact: true }).fill('small-model');
  await dialog.getByLabel('Modèle', { exact: true }).press('Enter');
  await expect(dialog).toHaveCount(0);
  const row = ai.getByRole('row', { name: /Local e2e/ });
  await expect(row).toContainText('small-model');
  await expect(row).toContainText('…4321');
  await row.getByRole('radio').click();
  await expect(row.getByRole('radio')).toBeChecked();
  await expect(row.getByRole('button', { name: 'Supprimer « Local e2e »' })).toBeDisabled();
  // Changed again: the key left empty stays; a click outside saves (R-DIALOG-01).
  await row.getByRole('button', { name: 'Modifier « Local e2e »' }).click();
  await dialog.getByLabel('Modèle', { exact: true }).fill('big-model');
  await page.mouse.click(10, 450);
  await expect(row).toContainText('big-model');
  await expect(row).toContainText('…4321');

  const search = page.locator('#search');
  await expect(search.getByText('Recherche internet intégrée de Claude')).toBeVisible();
  const add = async (kind: string, name: string) => {
    await search.getByRole('button', { name: 'Ajouter un moteur' }).click();
    await dialog.getByLabel('Type').selectOption({ label: kind });
    await dialog.getByLabel('Nom affiché').fill(name);
    if (kind === 'SearXNG') await dialog.getByLabel('Adresse de SearXNG').fill('https://search.example.test');
    await dialog.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(search.getByRole('row', { name: new RegExp(name) })).toBeVisible();
  };
  await add('SearXNG', 'Moteur un');
  await add('Tavily', 'Moteur deux');
  await search.getByRole('button', { name: 'Monter « Moteur deux »' }).click();
  await expect(search.getByRole('row').nth(1)).toContainText('Moteur deux');
  await search.getByLabel('Activer « Moteur un »').click();
  await expect(search.getByLabel('Activer « Moteur un »')).not.toBeChecked();
  await search.getByLabel('Utilisation des moteurs').selectOption({ label: 'Chacun son tour (round robin)' });
  await expect(page.getByLabel('Utilisation des moteurs')).toBeEnabled();
  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/providers.png` });
    await ai.getByRole('button', { name: 'Modifier « Local e2e »' }).click();
    await page.screenshot({ path: `${process.env.SHOTS}/provider-dialog.png` });
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 375, height: 800 });
    await ai.screenshot({ path: `${process.env.SHOTS}/providers-375.png` });
    await search.screenshot({ path: `${process.env.SHOTS}/search-375.png` });
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  await page.getByRole('tab', { name: 'Maison' }).click();
  await expect(page.getByLabel('Ville')).toHaveValue('Brouillonville');
  await page.getByRole('button', { name: 'Annuler' }).click();
  await page.goto('/administration#technical');
  await expect(search.getByLabel('Utilisation des moteurs')).toHaveValue('rotate');
  // Left as it was found, for the other tests.
  for (const name of ['Moteur un', 'Moteur deux']) {
    await search.getByRole('button', { name: `Supprimer « ${name} »` }).click();
    await dialog.getByRole('button', { name: 'Supprimer' }).click();
    await expect(search.getByRole('row', { name: new RegExp(name) })).toHaveCount(0);
  }
});

test('administration: a link to a section stops on it, even when what is above comes late', async ({
  page,
}) => {
  await login(page);
  await page.setViewportSize({ width: 1400, height: 700 });
  await page.route('**/api/prompts/defaults', async (r) => {
    await new Promise((done) => setTimeout(done, 800));
    await r.continue();
  });
  await page.goto('about:blank');
  await page.goto('/administration#extension'); // the link of the Chrome extension
  await expect(page.locator('#prompts textarea').first()).toBeAttached();
  await expect(page.getByRole('heading', { name: 'Extension Chrome' })).toBeInViewport();
  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, -3000); // the user leaves: not brought back
  await expect(page.getByRole('heading', { name: 'Extension Chrome' })).not.toBeInViewport();
});
