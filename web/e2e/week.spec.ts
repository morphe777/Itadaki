import { expect, type Locator, type Page, test } from '@playwright/test';
import { login } from './helpers';

/** Drag with the mouse, in small steps (dnd-kit starts a drag after 6 px), like a person would. */
async function dragTo(page: Page, from: Locator, to: Locator) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error('not visible');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 });
  // Near the edge of the screen the page scrolls by itself while dragging: aim again once it has stopped.
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(150);
    const c = await to.boundingBox();
    if (!c) break;
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 2 });
  }
  await page.mouse.up();
}

test('plan a week: typical week, propose, select in a row, reject, choose, swap by drag and drop, shopping list', async ({
  page,
}) => {
  await login(page);

  // Administration: two people, only three dinners covered.
  await page.getByRole('link', { name: 'Administration' }).click();
  for (const name of ['Alice', 'Bob']) {
    await page.getByRole('button', { name: 'Ajouter une personne' }).click();
    await page.getByLabel('Prénom').last().fill(name);
  }
  const rows = page.locator('table').first().locator('tbody tr');
  for (let d = 0; d < 7; d++) {
    const boxes = rows.nth(d).getByRole('checkbox');
    await boxes.nth(0).uncheck();
    if (d < 1 || d > 3) await boxes.nth(1).uncheck();
  }
  await page.getByLabel('Découvertes par semaine').fill('1');
  await page.getByLabel('Nouvelles assiettes par semaine').fill('1');
  await page.getByTestId('save-config').click();
  await expect(page.getByText('Enregistré.')).toBeVisible();

  // API key: saved apart from the form, never shown back (only its last 4 characters).
  // R-AI-01: the default provider is Anthropic; its key is entered next to it.
  await page.getByRole('tab', { name: 'Technique' }).click();
  const anthropic = page.locator('#ai').getByRole('row', { name: /Anthropic/ });
  await anthropic.getByRole('button', { name: /^Modifier/ }).click();
  const key = page.locator('dialog[open]').getByLabel("Clé d'API");
  await key.fill('sk-ant-invented-e2e-key-9876');
  await page.locator('dialog[open]').getByRole('button', { name: 'Enregistrer' }).click();
  await expect(anthropic).toContainText('…9876');
  await anthropic.getByRole('button', { name: /^Modifier/ }).click();
  await expect(key).toHaveValue('');
  await page.keyboard.press('Escape');

  // The menu engine takes its dishes from the recipes and the stock: fill the stock first (R-DISC-05).
  await page.goto('/recettes?tab=discoveries');
  await page.getByRole('button', { name: 'Vue vignettes' }).click();
  await page.getByLabel('Nouvelles recettes').fill('12');
  await page.getByRole('button', { name: 'Chercher maintenant' }).click();
  await expect(page.getByTestId('dish-card')).toHaveCount(12, { timeout: 15_000 });

  // Week: 3 meals to find (Tue, Wed, Thu dinners), 2 guests each.
  await page.getByRole('link', { name: 'Semaine', exact: true }).click();
  await page.getByRole('button', { name: 'Options de la semaine' }).click();
  await page.getByRole('menuitem', { name: 'Charger la semaine type' }).click();
  await page
    .getByRole('dialog', { name: 'Recharger la semaine type ?' })
    .getByRole('button', { name: 'Charger la semaine type' })
    .click();
  await expect(page.getByTestId('counter')).toHaveText('0 repas sur 3 · rien en attente');
  // R-WEEK-05: the number of guests follows the people present (Alice and Bob), without typing it.
  await page.getByTestId('slot-0').hover();
  await page.getByTestId('slot-0').getByTestId('slot-menu').click();
  await expect(page.getByRole('menuitem', { name: 'Convives : 2' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Propose dishes: one proposal in each free meal, and the cards below.
  await page.getByTestId('run-engine').click();
  const pending = page.getByTestId('row-proposal');
  await expect(pending).toHaveCount(3, { timeout: 15_000 });
  await expect(page.getByTestId('counter')).toHaveText('0 repas sur 3 · 3 propositions en attente');
  await expect(page.getByTestId('proposal').first()).toBeVisible();

  // ✓ in a row: the dish is placed there, with the « ajouté » badge, and the percentage follows.
  const first = (await pending.first().locator('span.break-words').textContent()) ?? '';
  await pending.first().getByRole('button', { name: 'Sélectionner' }).click();
  await expect(page.getByTestId('slot-0').getByTestId('placed')).toContainText(first);
  await expect(page.getByTestId('slot-0').getByText('ajouté')).toBeVisible();
  await expect(page.getByTestId('ready-percent')).toHaveText('33 %');

  // ✕ in a row: the meal is free again; a recipe is then chosen from the meal itself.
  await page.request.post('/api/recipes', { data: { name: 'Gratin inventé e2e' } });
  await page.getByTestId('slot-2').getByRole('button', { name: 'Rejeter' }).click();
  await expect(pending).toHaveCount(1);
  await page.getByTestId('slot-2').getByRole('button', { name: 'Choisir ou glisser un plat' }).click();
  await page.getByRole('textbox', { name: 'Ajouter' }).fill('Gratin inventé e2e');
  await page.getByRole('button', { name: /^Gratin inventé e2e/ }).click();
  await expect(page.getByTestId('slot-2').getByTestId('placed')).toContainText('Gratin inventé e2e');

  // R-PLACE-03: the dish of meal 0 dragged onto meal 2 swaps the two dishes.
  await dragTo(page, page.getByTestId('slot-0').getByTestId('placed'), page.getByTestId('slot-2'));
  await expect(page.getByTestId('slot-2').getByTestId('placed')).toContainText(first);
  await expect(page.getByTestId('slot-0').getByTestId('placed')).toContainText('Gratin inventé e2e');

  // Autosave: reload, the week is resumed where it was left.
  await page.reload();
  await expect(page.getByTestId('counter')).toHaveText('2 repas sur 3 · 1 proposition en attente');

  // « Sélectionner la proposition et faire la liste »: all placed, the shopping list is made and opened.
  await page.getByTestId('select-all').click();
  await expect(page).toHaveURL(/\/courses/);
  await expect(page.locator('tbody tr')).not.toHaveCount(0);
  // R-SHOP-02: « Oignon émincé », « Oignons » and « Oignon » of the placed dishes make one line.
  await expect(page.locator('tbody input[value^="Oignon"]')).toHaveCount(1);
  await page.getByTestId('add-product').fill('Piles');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.locator('tbody input[value="Piles"]')).toBeVisible();
  // R-SHOP-04: updating keeps what was corrected, without asking.
  const onion = page.getByRole('row').filter({ has: page.locator('input[value^="Oignon"]') });
  const quantity = onion.getByRole('textbox', { name: 'Quantité' });
  const asked = await quantity.inputValue();
  await quantity.fill('7');
  await quantity.press('Enter');
  await page.getByTestId('generate-list').click();
  await expect(page.getByText(/^Liste à jour/)).toBeVisible();
  await expect(quantity).toHaveValue('7');
  // Starting over asks first, in the app's own dialog: Cancel keeps the list; the notepad line always stays.
  await page.getByRole('button', { name: 'Repartir de zéro' }).click();
  const ask = page.getByRole('dialog', { name: 'Repartir de zéro ?' });
  await ask.getByRole('button', { name: 'Annuler' }).click();
  await expect(ask).toBeHidden();
  await expect(quantity).toHaveValue('7');
  await page.getByRole('button', { name: 'Repartir de zéro' }).click();
  await ask.getByRole('button', { name: 'Repartir de zéro' }).click();
  await expect(quantity).toHaveValue(asked);
  await expect(page.locator('tbody input[value="Piles"]')).toBeVisible();
  await page.getByRole('link', { name: 'Semaine', exact: true }).click();
  await expect(page.getByTestId('ready-percent')).toHaveText('100 %');
});

test('proposals: other dish, a card dropped on a filled meal, iPad portrait at night', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1700 }); // the cards and the meals on one screen, no scroll
  await login(page);
  await page.getByRole('button', { name: 'Semaine suivante' }).click();
  await page.getByTestId('run-engine').click();
  const pending = page.getByTestId('row-proposal');
  await expect(pending).toHaveCount(3, { timeout: 15_000 });
  // R-MENU-07: how the menu was made, offered only when the engine has something to say.
  const detail = page.getByRole('button', { name: 'Détail du calcul' });
  await expect(detail).toHaveCount(0);
  await page.route('**/api/weeks/by-date/**', async (route) => {
    const response = await route.fetch();
    const remark = { position: 0, short: 'Peu de légumes', text: 'Peu de légumes sur ce repas.' };
    await route.fulfill({ response, json: { ...(await response.json()), engine_remarks: [remark] } });
  });
  await page.reload();
  await expect(page.getByTestId('all-remarks')).toHaveCount(0); // a single remark: nothing more to see
  await page.getByTestId('remark').click();
  await detail.click();
  const trace = page.getByRole('dialog', { name: 'Détail du calcul' });
  await expect(trace.getByTestId('trace-turn')).toHaveCount(1);
  await expect(trace.getByText(/^Plats possibles : /)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.unroute('**/api/weeks/by-date/**');
  await page.reload();
  await expect(pending).toHaveCount(3);

  // R-MENU-12: the AI has just read this menu; a dish rejected, and the icon asks for another reading.
  const review = page.getByTestId('review');
  await expect(review).toBeEnabled();
  await expect(review).not.toHaveAttribute('data-stale');
  const other = page.getByTestId('slot-4');
  await other.getByRole('button', { name: 'Autre plat' }).click();
  await page.getByTestId('other-dish').getByRole('button', { name: 'Proposer' }).click();
  await expect(review).toHaveAttribute('data-stale');
  if (process.env.SHOTS)
    await page.getByTestId('engine-says').screenshot({ path: `${process.env.SHOTS}/says.png` });
  const menu = await page.getByTestId('week-grid').textContent();
  await review.click();
  await expect(page.getByText("Menu relu par l'IA.")).toBeVisible();
  await expect(review).not.toHaveAttribute('data-stale');
  expect(await page.getByTestId('week-grid').textContent()).toBe(menu); // no dish changes

  // R-PLACE-06: best days, then undone. The same dishes, whatever the days.
  const dishes = async () => (await pending.allTextContents()).sort();
  const same = await dishes();
  await page.getByTestId('arrange').click();
  const done = page.getByRole('status').filter({ hasText: /déjà aux meilleurs jours|plats déplacés/ });
  await expect(done).toBeVisible();
  expect(await dishes()).toEqual(same);
  const undo = done.getByRole('button', { name: 'Annuler' });
  if (await undo.count()) await undo.click();
  await expect.poll(() => page.getByTestId('week-grid').textContent()).toBe(menu);

  // R-WEEK-07, R-MENU-01: a profile and an instruction for one meal; the two other proposals stay.
  const slot2 = page.getByTestId('slot-2');
  const others = await Promise.all([0, 4].map((n) => page.getByTestId(`slot-${n}`).textContent()));
  const old = (await slot2.getByTestId('row-proposal').textContent()) ?? '';
  await slot2.hover();
  await slot2.getByTestId('slot-menu').click();
  await page.getByRole('menuitem', { name: 'Profil : Normal' }).click();
  await page.getByRole('menuitem', { name: 'Sport' }).click();
  await expect(slot2.getByText('Sport')).toBeVisible();
  await slot2.hover();
  await slot2.getByTestId('slot-menu').click();
  await page.getByRole('menuitem', { name: 'Proposer un autre plat…' }).click();
  await page.getByLabel('Consigne (facultatif)').fill('plus léger');
  await page.getByRole('dialog').getByRole('button', { name: 'Proposer' }).click();
  await expect(slot2.getByTestId('row-proposal')).not.toHaveText(old);
  expect(await Promise.all([0, 4].map((n) => page.getByTestId(`slot-${n}`).textContent()))).toEqual(others);

  // R-LEFT-01: leftovers for two, on this meal only.
  await slot2.hover();
  await slot2.getByTestId('slot-menu').click();
  await page.getByRole('menuitem', { name: /^Convives : / }).click();
  const leftovers = page.getByTestId('leftovers-editor');
  for (const n of ['1', '2']) {
    await leftovers.getByRole('button', { name: 'Restes pour une personne de plus' }).click();
    await expect(leftovers.getByTestId('guests')).toHaveText(n);
  }
  await page.keyboard.press('Escape');
  await expect(slot2.getByText('Restes pour 2')).toBeVisible();

  // ↻ in a row: replaced by another dish that fits the meal, without the AI.
  const before = (await page.getByTestId('slot-4').getByTestId('row-proposal').textContent()) ?? '';
  await page.getByTestId('slot-4').getByRole('button', { name: 'Autre plat' }).click();
  await page.getByLabel('Une envie ? (facultatif)').press('Enter'); // nothing said: at once
  await expect(page.getByTestId('slot-4').getByTestId('row-proposal')).not.toHaveText(before);

  // R-PROP-04: with a wish, the AI looks for this meal alone.
  const again = (await page.getByTestId('slot-4').getByTestId('row-proposal').textContent()) ?? '';
  await page.getByTestId('slot-4').getByRole('button', { name: 'Autre plat' }).click();
  await page.getByRole('button', { name: 'plus léger' }).click();
  await expect(page.getByLabel('Une envie ? (facultatif)')).toHaveValue('plus léger');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/other-dish.png` });
  const asked = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/engine'));
  await page.getByTestId('other-dish').getByRole('button', { name: 'Proposer' }).click();
  expect((await asked).postDataJSON()).toMatchObject({ instruction: 'plus léger' });
  await expect(page.getByTestId('slot-4').getByTestId('row-proposal')).not.toHaveText(again);

  // ✓ then a card dragged onto that filled meal: the dish there goes to « À placer » (R-PLACE-03).
  await page.getByTestId('slot-0').getByRole('button', { name: 'Sélectionner' }).click();
  const placed =
    (await page.getByTestId('slot-0').getByTestId('placed').locator('span.break-words').textContent()) ?? '';
  const free = page.getByTestId('proposal').and(page.locator('[data-status="proposed"]')).first();
  const label = (await free.locator('h3').textContent()) ?? '';
  await dragTo(page, free.getByRole('button', { name: /Déplacer/ }), page.getByTestId('slot-0'));
  await expect(page.getByTestId('slot-0').getByTestId('placed')).toContainText(label);
  // A dish on a meal leaves the list below (only what is not on a meal stays there).
  const carousel = page.getByTestId('carousel');
  await expect(carousel.getByRole('heading', { name: label, exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: /^Tout/ }).click();
  await expect(carousel.getByRole('heading', { name: label, exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: /À placer · 1/ }).click();
  await expect(page.getByTestId('proposal').filter({ hasText: placed })).toContainText('À placer');

  // « Tout effacer »: the pending proposals go, the placed dishes stay.
  await page.getByRole('tab', { name: /Tout/ }).click();
  await page.getByTestId('clear-proposals').click();
  await expect(page.getByText(/propositions effacées/)).toBeVisible();
  await expect(pending).toHaveCount(0);
  await expect(page.getByTestId('slot-0').getByTestId('placed')).toContainText(label);

  // iPad portrait, night theme: nothing wider than the screen.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('admin: the key of a provider just added can be pasted at once', async ({ page }) => {
  // Bug: the key field of a new provider only appeared after saving the configuration.
  await login(page);
  await page.getByRole('link', { name: 'Administration' }).click();
  await page.getByRole('tab', { name: 'Technique' }).click();
  await page.getByRole('button', { name: 'Ajouter un moteur' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Type').selectOption({ label: 'Brave Search' });
  await dialog.getByLabel("Clé d'API").fill('brave-invented-key-9876');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.locator('#search').getByRole('row', { name: /Brave/ })).toContainText('…9876');
});

test('recipes: the photo and the country flag of a recipe show in the list', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Recettes', exact: true }).click();
  await page.getByRole('button', { name: 'Nouvelle recette' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nom').first().fill('Tarte photo e2e');
  await dialog.getByLabel('Statut', { exact: true }).selectOption({ label: 'À refaire' });
  await dialog.getByLabel('Pays', { exact: true }).selectOption('JP');
  await dialog.getByLabel('Préparation (min)').fill('10');
  await dialog.getByLabel('Cuisson (min)').fill('25');
  await dialog
    .locator('input[type="file"]')
    .setInputFiles(new URL('./fixtures/dish.png', import.meta.url).pathname);
  await expect(dialog.getByRole('button', { name: 'Changer la photo' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  const row = page.getByRole('row', { name: /Tarte photo e2e/ });
  await expect(row.locator('img[src^="/api/photos/"]')).toBeVisible();
  await expect(row.getByRole('img', { name: 'Japon' })).toBeVisible(); // R-COUNTRY-01: the flag
  await expect(row.getByText('35 min')).toBeVisible(); // R-TIME-01: preparation + cooking
});

test('equipment: managed in Administration, ticked in a recipe', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Administration' }).click();
  const field = page.getByRole('textbox', { name: /Nouvel équipement/ });
  for (const name of ['Four', 'Wok']) {
    await field.fill(name);
    await field.press('Enter');
  }
  await field.fill('four');
  await field.press('Enter');
  await expect(page.getByText('« four » est déjà dans la liste.')).toBeVisible();
  await page.getByTestId('save-config').click();
  await expect(page.getByText('Enregistré.')).toBeVisible();

  await page.getByRole('link', { name: 'Recettes', exact: true }).click();
  await page.getByRole('button', { name: 'Nouvelle recette' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nom').first().fill('Wok e2e');
  await dialog.getByLabel('Statut', { exact: true }).selectOption({ label: 'À refaire' });
  await dialog.getByRole('button', { name: 'Wok', exact: true }).click();
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await page.getByRole('button', { name: 'Wok e2e' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Wok', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('search everywhere: Cmd+K finds a recipe and opens it', async ({ page }) => {
  await login(page);
  await page.keyboard.press('ControlOrMeta+k');
  const box = page.getByRole('dialog', { name: 'Rechercher' });
  await box.getByRole('textbox').fill('tarte photo');
  await expect(box.getByRole('button', { name: /Tarte photo e2e/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/recettes/);
  await expect(page.getByRole('dialog', { name: 'Tarte photo e2e' })).toBeVisible();
});

test('recipes: a click outside the recipe window saves and closes it', async ({ page }) => {
  await login(page);
  await page.getByRole('navigation').getByRole('link', { name: 'Recettes', exact: true }).click();
  await page.getByRole('button', { name: 'Tarte photo e2e' }).click();
  const dialog = page.getByRole('dialog', { name: 'Tarte photo e2e' });
  await dialog.getByLabel('Cuisson (min)').fill('50');
  await page.mouse.click(10, 450); // on the backdrop
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('row', { name: /Tarte photo e2e/ }).getByText('60 min')).toBeVisible();
});

test('windows never scroll sideways (recipe, component, news), desktop and iPad', async ({ page }) => {
  // Every element of the open window: nothing wider than its box (a hidden « i » bubble used to widen it).
  const sideways = () =>
    page.evaluate(() => {
      const d = document.querySelector('dialog[open]') as HTMLElement;
      return [d, ...d.querySelectorAll<HTMLElement>('div, form, section')]
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => `${e.tagName}.${e.className} ${e.scrollWidth}>${e.clientWidth}`);
    });
  const open = async (opener: Locator) => {
    await opener.click();
    await page.locator('dialog[open]').waitFor();
    expect(await sideways()).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  };
  await login(page);
  for (const width of [1440, 820]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.getByRole('navigation').getByRole('link', { name: 'Recettes', exact: true }).click();
    await open(page.getByRole('row').nth(1));
    await open(page.getByRole('button', { name: 'Nouvelle recette' }).first());
    await page.getByRole('tab', { name: /Composants/ }).click();
    await open(page.getByRole('button', { name: /Nouveau composant/ }).first());
    await page.getByRole('tab', { name: /Recettes/ }).click();
    await open(page.locator('footer').getByRole('button', { name: /^\d+\.\d+\.\d+$/ }));
  }
});

test('footer: version, commit and the last engine run, like Kura and Classy; what is new by version', async ({
  page,
}) => {
  await login(page);
  const footer = page.getByTestId('footer');
  // The engine ran in the earlier tests (fake AI, ready): « Dernier calcul <day> <time> ✓ ».
  await expect(footer).toContainText(
    /^Itadaki \d+\.\d+\.\d+ · \S+ {2}· {2}Dernier calcul \d\d\/\d\d \d\d:\d\d/,
  );
  await expect(footer.getByRole('img', { name: 'réussi' })).toBeVisible();
  await footer.getByRole('button', { name: /^\d+\.\d+\.\d+$/ }).click();
  const news = page.locator('dialog[open]');
  await expect(news.getByRole('heading', { level: 3 }).first()).toHaveText(
    /^\d+\.\d+\.\d+\s*\d{4}-\d\d-\d\d$/,
  );
  await expect(news.getByRole('heading', { name: /Unreleased/ })).toHaveCount(0);
  await expect(news.getByRole('link', { name: 'Historique complet' })).toBeVisible();
});

test('recipe versions: a new version is changed, compared, then made the main recipe', async ({ page }) => {
  await login(page);
  await page.getByRole('navigation').getByRole('link', { name: 'Recettes', exact: true }).click();
  await page.getByRole('button', { name: 'Omelette test' }).click();
  const dialog = page.getByRole('dialog', { name: 'Omelette test' });
  const versions = dialog.getByRole('region', { name: 'Versions' });
  await versions.getByRole('button', { name: 'Nouvelle version' }).click();
  await expect(versions.getByTestId('version-changes')).toHaveText('Identique à la recette principale');
  // R-VERSION-02: a copy of the main recipe; what is typed is coloured at once, before saving.
  await versions.getByLabel('Quantité').first().fill('6');
  await expect(versions.locator('[data-change=changed]').getByText('4 pièce → 6 pièce')).toBeVisible();
  await versions.getByRole('button', { name: 'Ajouter une étape' }).click();
  const steps = versions.getByRole('textbox', { name: /^Étape/ });
  await steps.last().fill('Parsemer de ciboulette.');
  await expect(versions.locator('[data-change=added]')).toContainText('+ ajouté');
  // A step deleted is shown struck through, and comes back with one click.
  await versions.getByRole('button', { name: "Supprimer l'étape 1", exact: true }).click();
  await expect(versions.locator('[data-change=removed]')).toHaveCount(1);
  await versions.getByRole('button', { name: 'Remettre' }).click();
  await expect(versions.locator('[data-change=removed]')).toHaveCount(0);
  await versions.getByLabel('Note').selectOption({ label: 'À refaire' });
  await versions.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(versions.getByTestId('version-changes')).toContainText('4 pièce → 6 pièce');
  await expect(versions.getByTestId('version-changes')).toContainText('+ étape');
  await versions.getByRole('button', { name: 'En faire la recette principale' }).click();
  await page
    .getByRole('dialog', { name: 'En faire la recette principale' })
    .getByRole('button', { name: 'En faire la recette principale' })
    .click();
  // The form opens again on the new main recipe; the former one is kept as version 3.
  const reopened = page.getByRole('dialog', { name: 'Omelette test' });
  await expect(reopened.getByLabel('Quantité').first()).toHaveValue('6');
  await expect(reopened.getByRole('region', { name: 'Versions' }).getByText('Version 3')).toBeVisible();
  await expect(
    reopened.getByRole('region', { name: 'Versions' }).getByText('Ancienne version principale'),
  ).toBeVisible();
});

test('kitchen mode: quantities for the guests, one step at a time, a timer from the step', async ({
  page,
}) => {
  await login(page);
  await page.getByRole('navigation').getByRole('link', { name: 'Recettes', exact: true }).click();
  await page.getByRole('button', { name: 'Gratin test' }).click();
  await page
    .getByRole('dialog', { name: 'Gratin test' })
    .getByRole('button', { name: 'Mode cuisine' })
    .click();
  const kitchen = page.getByTestId('kitchen');
  await expect(kitchen.getByTestId('cook-guests')).toHaveText('4');
  await expect(kitchen.getByText('1 kg')).toBeVisible();
  await kitchen.getByRole('button', { name: 'Un convive de moins' }).click();
  await kitchen.getByRole('button', { name: 'Un convive de moins' }).click();
  await expect(kitchen.getByTestId('cook-guests')).toHaveText('2');
  await expect(kitchen.getByText('0.5 kg')).toBeVisible();
  await expect(kitchen.getByTestId('cook-step')).toHaveText('Étape 1 sur 2');
  await kitchen.getByRole('button', { name: 'Suivante' }).click();
  await expect(kitchen.getByText('Cuire au four.')).toBeVisible();
  await page.getByRole('navigation').getByRole('link', { name: 'Recettes', exact: true }).click();
  await page.getByRole('button', { name: 'Omelette test' }).click();
  await page
    .getByRole('dialog', { name: 'Omelette test' })
    .getByRole('button', { name: 'Mode cuisine' })
    .click();
  await kitchen.getByRole('button', { name: 'Suivante' }).click();
  await kitchen.getByRole('button', { name: 'Minuteur 3 min' }).click();
  await expect(kitchen.getByTestId('timer-left')).toHaveText(/^(3:00|2:5\d)$/);
});

test('rate a meal in two taps on an iPhone, then add a comment', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  // A meal of the last days with a dish, set up through the API (the same session as the page).
  const current = await (await page.request.get('/api/weeks/current')).json();
  const start = new Date(`${current.start_date}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 7);
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  let week = await (await page.request.post(`/api/weeks/by-date/${start.toISOString().slice(0, 10)}`)).json();
  const recipes = await (await page.request.get('/api/recipes?q=Gratin test')).json();
  week = await (
    await page.request.post(`/api/weeks/${week.id}/proposals`, { data: { recipe_id: recipes[0].id } })
  ).json();
  const slot = week.slots.filter((s: { day: string; covered: boolean }) => s.covered && s.day < today).at(-1);
  await page.request.patch(`/api/weeks/${week.id}/slots/${slot.id}`, {
    data: { proposal_id: week.proposals[0].id },
  });

  await page.goto('/noter'); // tap 1: the notification opens this page
  const card = page.getByRole('region', { name: 'Gratin test' });
  // R-RATE-03: not made after all, then a slip of the finger taken back.
  await card.getByRole('button', { name: 'Pas fait' }).click();
  await expect(page.getByText('« Gratin test » : pas fait.')).toBeVisible();
  await expect(page.getByLabel('Un commentaire ? (facultatif)')).toHaveCount(0);
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(page.getByText('« Gratin test » : pas fait.')).toBeHidden();
  await card.getByRole('button', { name: 'À refaire' }).click(); // tap 2
  await expect(card).toBeHidden();
  await expect(page.getByText('« Gratin test » : À refaire.')).toBeVisible();
  await page.getByLabel('Un commentaire ? (facultatif)').fill('Encore plus épicé');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Commentaire enregistré.')).toBeVisible();
  const recipe = await (await page.request.get(`/api/recipes/${recipes[0].id}`)).json();
  expect(recipe.status).toBe('again');
});

test.describe(() => {
  test.use({ serviceWorkers: 'allow' });
  test('notifications: the app can be added to the Home Screen, the reminder hour is set in Administration', async ({
    page,
  }) => {
    await login(page);
    const manifest = await (await page.request.get('/manifest.webmanifest')).json();
    expect(manifest.display).toBe('standalone');
    // The service worker that shows the notifications is running for the whole app.
    await expect
      .poll(() =>
        page.evaluate(async () =>
          (await navigator.serviceWorker.getRegistrations()).map((r) => [
            new URL(r.scope).pathname,
            !!r.active,
          ]),
        ),
      )
      .toEqual([['/', true]]);
    await page.getByRole('link', { name: 'Administration' }).click();
    await page.getByRole('tab', { name: 'Technique' }).click();
    const section = page.locator('section#notifications');
    await expect(section.getByText('Appareils qui reçoivent les notifications : 0')).toBeVisible();
    await expect(section.getByRole('button', { name: 'Envoyer un test' })).toBeDisabled();
    await section.getByLabel('Heure du rappel').fill('07:30');
    await page.getByTestId('save-config').click();
    await expect(page.getByText('Enregistré.')).toBeVisible();
    await expect
      .poll(async () => (await (await page.request.get('/api/config')).json()).rating_reminder)
      .toBe('07:30');
  });
});

test('deletion: asked in the app dialog above the recipe, Cancel and Escape keep it', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Recettes', exact: true }).click();
  await page.getByRole('button', { name: 'Nouvelle recette' }).first().click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Nom').first().fill('Recette à supprimer');
  await form.getByRole('button', { name: 'Enregistrer' }).click();
  // Never rated: the recipe is a discovery, and its tab opens.
  await expect(page.getByRole('tab', { name: 'Découvertes' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Recette à supprimer', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Modifier' }).click();
  const recipe = page.getByRole('dialog', { name: 'Recette à supprimer' });
  const ask = page.getByRole('dialog', { name: 'Supprimer', exact: true });
  const remove = recipe.getByRole('button', { name: 'Supprimer', exact: true }).last();
  await remove.click();
  await expect(ask).toContainText('Supprimer « Recette à supprimer » ?');
  await ask.getByRole('button', { name: 'Annuler' }).click();
  await expect(ask).toBeHidden();
  await remove.click();
  await page.keyboard.press('Escape');
  await expect(ask).toBeHidden();
  await expect(recipe).toBeVisible(); // Escape closes the question only
  await remove.click();
  await ask.getByRole('button', { name: 'Supprimer' }).click();
  await expect(recipe).toBeHidden();
  await expect(page.getByRole('button', { name: 'Recette à supprimer' })).toHaveCount(0);
});

test('R-PLATE-01: starter components, a plate composed on a free meal, then changed', async ({ page }) => {
  await login(page);
  await page.goto('/recettes?tab=components');
  await page.getByRole('button', { name: 'Ajouter les composants de départ' }).click();
  await expect(page.getByText(/composants ajoutés/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Haricots verts' })).toBeVisible();

  // A week nobody else uses in these tests.
  await page.goto('/?start=2027-06-01');
  const free = page.getByRole('button', { name: 'Choisir ou glisser un plat' }).first();
  await free.click();
  await page.getByRole('button', { name: 'Composer une assiette' }).click();
  const dialog = page.getByRole('dialog', { name: 'Composer une assiette' });
  await dialog.getByLabel('Protéine').selectOption({ label: 'Nuggets de poulet' });
  await dialog.getByLabel('Féculent').selectOption({ label: 'Riz' });
  await dialog.getByLabel('Légume').selectOption({ label: 'Haricots verts' });
  await expect(dialog.getByText('Temps : 15 min')).toBeVisible();
  await dialog.getByRole('button', { name: 'Placer sur le repas' }).click();
  const placed = page.getByTestId('placed').filter({ hasText: 'Nuggets de poulet + Riz + Haricots verts' });
  await expect(placed).toBeVisible();

  // Placed, the plate keeps its pencil, in sight without hovering.
  const cell = page.locator('[data-drop]').filter({ has: placed });
  await cell.getByRole('button', { name: "Modifier l'assiette" }).click();
  const edit = page.getByRole('dialog', { name: "Modifier l'assiette" });
  await edit.getByLabel('Féculent').selectOption({ label: 'Purée' });
  await edit.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByTestId('placed')).toContainText('Nuggets de poulet + Purée + Haricots verts');

  // Several vegetables: added, kept when the plate is opened again, removed.
  const plate = page.locator('[data-drop]').filter({ has: page.getByTestId('placed') });
  const change = async () => {
    await plate.hover();
    await plate.getByTestId('slot-menu').click();
    await page.getByRole('menuitem', { name: "Modifier l'assiette" }).click();
  };
  const placedNow = page.getByTestId('placed');
  await change();
  await edit.getByRole('button', { name: 'Ajouter un légume' }).click();
  await expect(
    edit.getByLabel('Légume 2', { exact: true }).locator('option', { hasText: 'Haricots verts' }),
  ).toHaveCount(0);
  const second = await edit.getByLabel('Légume 2', { exact: true }).locator('option').nth(1).textContent();
  await edit.getByLabel('Légume 2', { exact: true }).selectOption({ index: 1 });
  for (const _ of [3, 4]) await edit.getByRole('button', { name: 'Ajouter un légume' }).click();
  await expect(edit.getByRole('button', { name: 'Ajouter un légume' })).toHaveCount(0); // four at most
  await edit.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(placedNow).toContainText(`Nuggets de poulet + Purée + Haricots verts + ${second}`);
  await change();
  await expect(edit.getByLabel('Légume 2', { exact: true }).locator('option:checked')).toHaveText(
    second ?? '',
  );
  await edit.getByRole('button', { name: 'Retirer le légume 1' }).click();
  await edit.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(placedNow).not.toContainText('Haricots verts');
  await expect(placedNow).toContainText(`Nuggets de poulet + Purée + ${second}`);
});

test('R-DISC-01: search for new recipes now, read one, rate it by hand, reject another', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Administration' }).click();
  await page.getByLabel('Stock visé').fill('40');
  await page.getByTestId('save-config').click();
  await expect(page.getByText('Enregistré.')).toBeVisible();
  await page.goto('/recettes?tab=discoveries');
  await expect(page.getByTestId('discovery-stock')).toContainText('/ 40');
  await page.getByRole('button', { name: 'Vue vignettes' }).click();
  const state = await (await page.request.get('/api/discoveries')).json();
  const before = state.items.length;
  await expect(page.getByTestId('dish-card')).toHaveCount(before);
  await page.getByLabel('Nouvelles recettes').fill('2');
  await page.getByRole('button', { name: 'Chercher maintenant' }).click();
  const cards = page.getByTestId('dish-card');
  await expect(cards).toHaveCount(before + 2);
  await expect(page.getByTestId('discovery-stock')).toHaveText(`Stock : ${before + 2} / 40`);
  await expect(page.getByText('Dernière recherche : 2 trouvées sur 2 demandées.')).toBeVisible();

  // The card opens the whole recipe; once rated, it is in the recipes with its photo and its original title.
  const name = (await cards.first().locator('.font-semibold').first().textContent()) ?? '';
  await page.getByRole('button', { name: `Voir ${name}` }).click();
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog.getByText('Ingrédients pour 4 personnes')).toBeVisible();
  await dialog.getByRole('button', { name: 'Modifier' }).click();
  await dialog.getByLabel('Statut', { exact: true }).selectOption({ label: 'À refaire' });
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(cards).toHaveCount(before + 1);
  const other = (await cards.first().locator('.font-semibold').first().textContent()) ?? '';
  await page.getByRole('button', { name: `Rejeter ${other}` }).click();
  await page
    .getByRole('dialog', { name: 'Rejeter cette découverte ?' })
    .getByRole('button', { name: 'Rejeter' })
    .click();
  await expect(cards).toHaveCount(before);
  // R-DISC-07: the details say where each dish went.
  await page.getByRole('button', { name: 'Détail de la recherche' }).click();
  const details = page.getByRole('dialog', { name: 'Détail de la recherche' });
  await expect(details.getByRole('listitem').filter({ hasText: name })).toContainText('Notée');
  await expect(details.getByRole('listitem').filter({ hasText: other })).toContainText('Rejetée');
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Recettes' }).click();
  await page.getByRole('button', { name: 'Vue tableau' }).click();
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toContainText('Tesuto-don');
  await expect(row.locator('img')).toBeVisible();
});

test('R-LEFT-02: a lunch taken to work is cooked with the dinner before', async ({ page }) => {
  await login(page);
  const send = async (method: 'post' | 'patch', path: string, data: unknown) => {
    const r = await page.request[method](`/api${path}`, { data });
    expect(r.ok(), `${path}: ${r.status()}`).toBe(true);
    return r.json();
  };
  const dish = await send('post', '/recipes', {
    name: 'Plat du bureau e2e',
    base_servings: 4,
    ingredients: [],
  });
  let week = await send('post', '/weeks/by-date/2028-04-04', {});
  week = await send('post', `/weeks/${week.id}/proposals`, { recipe_id: dish.id });
  const [evening, lunch] = week.slots;
  await send('patch', `/weeks/${week.id}/slots/${evening.id}`, {
    covered: true,
    fixed: '',
    proposal_id: week.proposals[0].id,
  });
  await send('patch', `/weeks/${week.id}/slots/${lunch.id}`, { covered: false, lunchboxes: 0 });

  await page.goto('/?start=2028-04-04');
  const cell = page.getByTestId(`slot-${lunch.position}`);
  await expect(cell).toContainText('Pas à la maison');
  await cell.hover();
  await cell.getByTestId('slot-menu').click();
  await page.getByRole('menuitem', { name: 'Repas boulot : 0' }).click();
  await page.getByRole('button', { name: 'Une personne de plus au boulot' }).click();
  await expect(cell.getByTestId('lunchbox')).toHaveText('Boulot pour 1');
  await expect(cell).toContainText('Plat du bureau e2e'); // what is in the box
  await expect(page.getByTestId(`slot-${evening.position}`)).toContainText('Restes pour 1');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/work.png` });
  await page.keyboard.press('Escape');

  // Nobody cooks the evening before: said on the lunch.
  await send('patch', `/weeks/${week.id}/slots/${evening.id}`, { off_track: 'Restaurant' });
  await page.reload();
  await cell.getByTestId('lunchbox').hover();
  await expect(page.locator('[data-tip]')).toContainText('cuisiné la veille');
});

test('the menu bar fits on every screen, and the analysis is always one click away', async ({ page }) => {
  await login(page);
  // Seven meals to rate: the badge takes its room too.
  await page.route('**/api/ratings/pending', (route) => route.fulfill({ json: Array(7).fill({}) }));
  await page.goto('/courses');
  await expect(page.getByTestId('to-rate')).toHaveText('7');
  for (const width of [375, 768, 820, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const bar = page.locator('header > div');
    expect(await bar.evaluate((e) => e.scrollWidth - e.clientWidth), `${width} px`).toBeLessThanOrEqual(0);
    await expect(page.getByRole('link', { name: 'Analyse' }).filter({ visible: true })).toHaveCount(1);
  }
});

test('R-PROP-06: on an iPhone, the proposals are sorted one after the other with a swipe', async ({
  page,
}) => {
  await login(page);
  const send = async (method: 'post' | 'patch' | 'get', path: string, data?: unknown) => {
    const r = await page.request[method](`/api${path}`, data === undefined ? {} : { data });
    expect(r.ok(), `${path}: ${r.status()}`).toBe(true);
    return r.json();
  };
  for (let n = 1; n <= 8; n++) await send('post', '/recipes', { name: `Tri ${n} e2e`, base_servings: 4 });
  const week = await send('post', '/weeks/by-date/2028-07-04', {});
  const free = week.slots.filter((s: { fixed: string }) => !s.fixed);
  for (const [n, s] of free.entries())
    await send('patch', `/weeks/${week.id}/slots/${s.id}`, { covered: n < 4 });
  await send('post', `/weeks/${week.id}/engine`, {});
  await expect
    .poll(async () => (await send('get', '/weeks/by-date/2028-07-04')).last_run.status, { timeout: 20_000 })
    .toBe('done');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?start=2028-07-04');
  await page.getByRole('button', { name: 'Trier', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Trier les propositions' });
  const card = box.getByTestId('sort-card');
  const left = box.getByTestId('sort-left');
  const name = async () => (await card.getByRole('heading').textContent()) ?? '';
  const swipe = async (x: number, y: number) => {
    const b = await card.boundingBox();
    if (!b) throw new Error('no card');
    const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + x, cy + y, { steps: 6 });
    if (process.env.SHOTS && x > 100) await page.screenshot({ path: `${process.env.SHOTS}/sort.png` });
    await page.mouse.up();
  };
  await expect(left).toHaveText('reste 4');
  const first = await name();
  await swipe(40, 0); // not far enough: it comes back
  await expect(left).toHaveText('reste 4');
  await swipe(160, 10);
  await expect(left).toHaveText('reste 3');
  const second = await name();
  expect(second).not.toBe(first);
  await swipe(-160, 10);
  await expect(left).toHaveText('reste 2');
  await box.getByRole('button', { name: `Annuler : ${second}` }).click();
  await expect(card.getByRole('heading')).toHaveText(second);
  await box.getByRole('button', { name: 'Rejeter' }).click();
  await expect(left).toHaveText('reste 2');
  const third = await name();
  await swipe(5, -200); // another dish for the same meal
  await expect(card.getByRole('heading')).not.toHaveText(third);
  await expect(left).toHaveText('reste 2');
  await box.getByRole('button', { name: 'Sélectionner' }).click();
  await expect(left).toHaveText('reste 1');
  await box.getByRole('button', { name: 'Sélectionner' }).click();
  await expect(box.getByTestId('sort-summary')).toHaveText('3 sélectionné(s), 1 rejeté(s)');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sorted.png` });
  const now = await send('get', '/weeks/by-date/2028-07-04');
  expect(now.slots.filter((s: { proposal_id: number | null }) => s.proposal_id).length).toBe(3);
  await box.getByRole('button', { name: 'Faire la liste de courses' }).click();
  await expect(page).toHaveURL(/\/courses/);
});
