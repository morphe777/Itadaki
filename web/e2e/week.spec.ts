import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

const PASSWORD = 'e2e-password-1234';

function setupCode(): string {
  const log = readFileSync(new URL('../../data/e2e/server.log', import.meta.url), 'utf8');
  const codes = [...log.matchAll(/setup_code: ([A-F0-9]+)/g)];
  return codes[codes.length - 1][1];
}

async function login(page: Page) {
  await page.goto('/');
  await page.getByRole('heading', { level: 1 }).waitFor();
  const create = page.getByRole('heading', { name: 'Créer le mot de passe' });
  if (await create.isVisible()) {
    await page.getByLabel('Code à usage unique').fill(setupCode());
    await page.getByLabel('Mot de passe', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirmer le mot de passe').fill(PASSWORD);
    await page.getByRole('button', { name: 'Créer le mot de passe' }).click();
  } else {
    await page.getByLabel('Mot de passe', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Se connecter' }).click();
  }
  await expect(page.getByRole('link', { name: 'Administration' })).toBeVisible();
}

test('plan a week: typical week, engine, keep, place by drag and drop and with « Place », shopping list', async ({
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
  await page.getByLabel('Nouvelles recettes par semaine').fill('1');
  await page.getByLabel('Recettes bonus').fill('0');
  await page.getByTestId('save-config').click();
  await expect(page.getByText('Enregistré.')).toBeVisible();

  // API key: saved apart from the form, never shown back (only its last 4 characters).
  // R-AI-01: the default provider is Anthropic; its key is entered next to it.
  const key = page.getByLabel("Clé d'API Anthropic");
  await key.fill('sk-ant-invented-e2e-key-9876');
  await key.locator('xpath=..').getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Enregistrée (…9876)')).toBeVisible();
  await expect(key).toHaveValue('');

  // Week: 3 meals to find (Tue, Wed, Thu dinners), 2 guests each.
  await page.getByRole('link', { name: 'Semaine', exact: true }).click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Charger la semaine type' }).click();
  await expect(page.getByTestId('counter')).toHaveText('0 / 3 repas placés');
  // R-WEEK-05: the number of guests follows the people present (Alice and Bob), without typing it.
  await expect(page.getByTestId('slot-0').getByTestId('guests')).toHaveText('2');
  await page.getByTestId('run-engine').click();
  await expect(page.getByTestId('proposal')).toHaveCount(3);

  // Keep all, then drag the first kept dish onto the first slot.
  const keep = page.getByRole('button', { name: 'Sélectionner', exact: true });
  for (let left = 2; left >= 0; left--) {
    await keep.first().click();
    await expect(keep).toHaveCount(left); // wait for the saved week before the next click
  }
  await expect(page.getByRole('button', { name: 'Sélectionner', exact: true })).toHaveCount(0);
  const dish = page
    .getByTestId('proposal')
    .first()
    .getByRole('button', { name: /Déplacer/ });
  const slot = page.getByTestId('slot-0');
  await dish.hover();
  await page.mouse.down();
  await slot.hover({ position: { x: 20, y: 60 } });
  await slot.hover({ position: { x: 30, y: 70 } });
  await page.mouse.up();
  await expect(page.getByTestId('counter')).toHaveText('1 / 3 repas placés');

  // Autosave: reload, the week is resumed where it was left.
  await page.reload();
  await expect(page.getByTestId('counter')).toHaveText('1 / 3 repas placés');

  // Manual add: an unknown recipe is created and kept in one step, with a visible confirmation.
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await page.getByRole('textbox', { name: 'Ajouter' }).fill('Gratin inventé e2e');
  await page.getByRole('button', { name: /Créer la recette « Gratin inventé e2e »/ }).click();
  await expect(page.getByText('« Gratin inventé e2e » ajouté aux plats sélectionnés')).toBeVisible();
  await expect(page.getByTestId('proposal').filter({ hasText: 'Gratin inventé e2e' })).toBeVisible();

  // R-PLACE-01: « Place » puts the selected dishes on the free meals.
  await page.getByRole('button', { name: 'Placer', exact: true }).click();
  await expect(page.getByTestId('counter')).toHaveText('3 / 3 repas placés');

  // Shopping list: computed for 2 guests from a 4-servings recipe, plus a notepad line.
  await page.getByRole('link', { name: 'Courses' }).click();
  await page.getByTestId('generate-list').click();
  await expect(page.locator('tbody tr')).not.toHaveCount(0);
  await page.getByTestId('notepad').fill('Piles');
  await page.getByRole('button', { name: 'Ajouter' }).click();
  await expect(page.locator('tbody input[value="Piles"]')).toBeVisible();
});

test('admin: the key of a provider just added can be pasted at once', async ({ page }) => {
  // Bug: the key field of a new provider only appeared after saving the configuration.
  await login(page);
  await page.getByRole('link', { name: 'Administration' }).click();
  await page.getByRole('button', { name: 'Brave' }).click();
  const key = page.getByLabel(/^Clé d'API Brave/).last();
  await key.fill('brave-invented-key-9876');
  await key.locator('xpath=..').getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText(/Clé de « Brave.* » enregistrée/)).toBeVisible();
  await expect(page.getByText('Enregistrée (…9876)').last()).toBeVisible();
});

test('recipes: the photo and the country flag of a recipe show in the list', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Recettes', exact: true }).click();
  await page.getByRole('button', { name: 'Nouvelle recette' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nom').first().fill('Tarte photo e2e');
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
