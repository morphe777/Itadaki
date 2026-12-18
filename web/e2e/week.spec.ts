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

test('plan a week: typical week, engine, keep, place by drag and drop, shopping list', async ({ page }) => {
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
  const key = page.getByLabel('Claude (Anthropic)');
  await key.fill('sk-ant-invented-e2e-key-9876');
  await key.locator('xpath=../..').getByRole('button', { name: 'Enregistrer' }).click();
  await expect(key).toHaveAttribute('placeholder', 'Enregistrée (…9876)');
  await expect(key).toHaveValue('');

  // Week: 3 meals to find (Tue, Wed, Thu dinners), 2 guests each.
  await page.getByRole('link', { name: 'Semaine' }).click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Charger la semaine type' }).click();
  await expect(page.getByTestId('counter')).toHaveText('Repas placés : 0 / 3 à trouver');
  await page.getByTestId('run-engine').click();
  await expect(page.getByTestId('proposal')).toHaveCount(3);

  // Keep all, then drag the first kept dish onto the first slot.
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Garder' }).first().click();
  await expect(page.getByText('Plats gardés : 3')).toBeVisible();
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
  await expect(page.getByTestId('counter')).toHaveText('Repas placés : 1 / 3 à trouver');

  // Autosave: reload, the week is resumed where it was left.
  await page.reload();
  await expect(page.getByTestId('counter')).toHaveText('Repas placés : 1 / 3 à trouver');

  // Shopping list: computed for 2 guests from a 4-servings recipe, plus a notepad line.
  await page.getByRole('link', { name: 'Courses' }).click();
  await page.getByTestId('generate-list').click();
  await expect(page.locator('tbody tr')).not.toHaveCount(0);
  await page.getByTestId('notepad').fill('Piles');
  await page.getByRole('button', { name: 'Ajouter' }).click();
  await expect(page.locator('tbody input[value="Piles"]')).toBeVisible();
});
