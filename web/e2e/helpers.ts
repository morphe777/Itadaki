import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';

export const PASSWORD = 'e2e-password-1234';

function setupCode(): string {
  const log = readFileSync(
    new URL(`../../data/e2e${process.env.E2E_SLOT ?? ''}/server.log`, import.meta.url),
    'utf8',
  );
  const codes = [...log.matchAll(/setup_code: ([A-F0-9]+)/g)];
  return codes[codes.length - 1][1];
}

export async function login(page: Page) {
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
  // The bar of the top, or the round button of a phone and of the kitchen (R-VIEW-01).
  await expect(
    page
      .getByRole('link', { name: 'Administration' })
      .or(page.getByRole('button', { name: 'Affichage, recherche, réglages' })),
  ).toBeVisible();
}

/** The status of the recipe card, chosen in its menu. */
export async function chooseStatus(page: Page, dialog: Locator, status: string) {
  await dialog.getByRole('button', { name: /^Statut/ }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${status}`) }).click();
  await expect(dialog.getByRole('button', { name: `Statut : ${status}` })).toBeVisible();
}
