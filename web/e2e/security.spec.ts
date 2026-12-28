import { expect, request, test } from '@playwright/test';
import { login, PASSWORD } from './helpers';

const NEW = 'another-password-5678';

test('R-AUTH-02: a new password logs the other devices out, this one stays', async ({ page, baseURL }) => {
  await login(page);
  const phone = await request.newContext({ baseURL });
  const enter = (password: string) => phone.post('/api/auth/login', { data: { password } });
  expect((await enter(PASSWORD)).status()).toBe(200);

  await page.goto('/administration#security');
  await expect(page.getByTestId('other-sessions')).toContainText(/: [1-9]/);
  await page.getByRole('button', { name: 'Changer le mot de passe' }).click();
  const dialog = page.getByRole('dialog', { name: 'Changer le mot de passe' });
  const change = async (current: string, password: string, again = password) => {
    await dialog.getByLabel('Mot de passe actuel', { exact: true }).fill(current);
    await dialog.getByLabel('Nouveau mot de passe', { exact: true }).fill(password);
    await dialog.getByLabel('Confirmer le mot de passe', { exact: true }).fill(again);
    await dialog.getByLabel('Confirmer le mot de passe', { exact: true }).press('Enter');
  };
  await change('not-the-password', NEW);
  await expect(dialog.getByRole('alert')).toHaveText('Le mot de passe actuel est incorrect.');
  await change(PASSWORD, NEW, `${NEW}9`);
  await expect(dialog.getByRole('alert')).toHaveText('Les deux mots de passe sont différents.');
  await change(PASSWORD, NEW);
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('other-sessions')).toContainText(': 0');
  expect((await phone.get('/api/config')).status()).toBe(401);

  // The same without a new password, after a question.
  expect((await enter(NEW)).status()).toBe(200);
  await page.reload();
  await expect(page.getByTestId('other-sessions')).toContainText(': 1');
  await page.getByRole('button', { name: 'Déconnecter les autres appareils' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Déconnecter les autres appareils' }).click();
  await expect(page.getByTestId('other-sessions')).toContainText(': 0');
  expect((await phone.get('/api/config')).status()).toBe(401);

  // Back to the password of the other tests of this server.
  await page.getByRole('button', { name: 'Changer le mot de passe' }).click();
  await change(NEW, PASSWORD);
  await expect(dialog).toBeHidden();
  await phone.dispose();
});

test('R-AUTH-01: after too many wrong passwords, the page says to wait', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  // Answered here: a real pause of one minute would hold the other tests of this server.
  await page.route('**/api/auth/login', (route) =>
    route.fulfill({ status: 429, json: { detail: 'too many attempts' } }),
  );
  await page.getByLabel('Mot de passe', { exact: true }).fill('nope');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('alert')).toHaveText("Trop d'essais. Attendre une minute, puis réessayer.");
});

test('R-SEC-01: a provider sent to another address asks for its key again', async ({ page }) => {
  await login(page);
  await page.goto('/administration#ai');
  await page.getByRole('button', { name: 'Ajouter un fournisseur' }).first().click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nom affiché', { exact: true }).fill('IA déplacée e2e');
  await dialog.getByLabel("Adresse de l'API", { exact: true }).fill('https://ai.example.test/v1');
  await dialog.getByLabel("Clé d'API", { exact: true }).fill('invented-key-1234');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole('row', { name: /IA déplacée e2e/ });
  await expect(row).toContainText('1234');
  await row.getByRole('button', { name: /Modifier/ }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel("Adresse de l'API", { exact: true }).fill('https://other.example.test/v1');
  await expect(dialog.getByLabel("Clé d'API", { exact: true })).toHaveAttribute(
    'placeholder',
    /coller à nouveau la clé/,
  );
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dialog).toBeHidden();
  await expect(row).not.toContainText('1234');
});

test('R-HTTP-01: no page asks for anything the browser is told to refuse', async ({ page }) => {
  const refused: string[] = [];
  page.on('console', (m) => {
    if (m.text().includes('Content Security Policy')) refused.push(m.text());
  });
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  await login(page);
  // The script written in the page has run: day or night is known before the first paint.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  for (const path of [
    '/',
    '/courses',
    '/recettes',
    '/produits',
    '/administration',
    '/administration#technical',
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await page.waitForLoadState('networkidle');
  }
  expect(refused).toEqual([]);
});

test('administration: a token is created in a window, like a provider, and shown once', async ({ page }) => {
  await login(page);
  await page.goto('/administration#tokens');
  const section = page.locator('#tokens');
  await expect(section.getByRole('textbox')).toHaveCount(0); // nothing to fill in the page itself
  await section.getByRole('button', { name: 'Créer un jeton' }).click();
  const dialog = page.getByRole('dialog', { name: 'Créer un jeton' });
  await dialog.getByLabel('Nom', { exact: true }).fill('jeton e2e');
  await dialog.getByLabel('Droits', { exact: true }).selectOption({ label: 'Lecture et écriture' });
  await dialog.getByRole('button', { name: 'Créer', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(section.getByRole('row', { name: /jeton e2e/ })).toContainText('Lecture et écriture');
  const token = (await section.locator('code').textContent()) ?? '';
  expect(token).toMatch(/^itk_/);
  const answer = await page.request.get('/api/recipes', { headers: { authorization: `Bearer ${token}` } });
  expect(answer.status()).toBe(200);
  await section
    .getByRole('row', { name: /jeton e2e/ })
    .getByRole('button', { name: 'Supprimer' })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
  await expect(section.getByRole('row', { name: /jeton e2e/ })).toHaveCount(0);
  await expect(section.locator('code')).toHaveCount(0); // a token that is gone is no longer offered
});
