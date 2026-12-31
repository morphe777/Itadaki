import { expect, type Page, test } from '@playwright/test';
import { login } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS)
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: 'disabled' });
};
const send = async (page: Page, method: 'post' | 'put' | 'patch' | 'get', path: string, data?: unknown) => {
  const r = await page.request[method](`/api${path}`, data === undefined ? {} : { data });
  expect(r.ok(), `${path}: ${r.status()}`).toBe(true);
  return r.json();
};
const ago = (days: number) => {
  const d = new Date(Date.now() - days * 86_400_000);
  return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
};

/** The meals of the last days, emptied then filled: dishes by number of days ago, all of them dinners. */
const meals = async (
  page: Page,
  dishes: Record<number, { recipe_id: number } | { component_ids: number[] }>,
) => {
  const starts = new Set<string>();
  for (const n of [1, 8, 15])
    starts.add((await send(page, 'post', `/weeks/by-date/${ago(n)}`, {})).start_date);
  for (const start of starts) {
    let week = await send(page, 'get', `/weeks/by-date/${start}`);
    for (const s of week.slots) {
      const n = [1, 2, 3, 4, 5, 6, 7, 8].find((x) => ago(x) === s.day);
      const dish = n && s.meal === 'dinner' ? dishes[n] : undefined;
      const url = `/weeks/${week.id}/slots/${s.id}`;
      if (s.rating) await send(page, 'put', `${url}/rating`, { rating: '' }).catch(() => {});
      await send(page, 'patch', url, { covered: !!dish, fixed: '' });
      if (!dish) continue;
      week = await send(page, 'post', `/weeks/${week.id}/proposals`, dish);
      await send(page, 'patch', url, { proposal_id: week.proposals.at(-1).id });
    }
  }
};
const recipe = async (page: Page, name: string, status: string) =>
  (await send(page, 'post', '/recipes', { name, base_servings: 4, status })).id as number;
const statusOf = async (page: Page, id: number) => {
  const r = await send(page, 'get', `/recipes/${id}`);
  return [r.status, r.to_change];
};

test('R-RATE-01, R-RATE-04: each meal on its line, its answer and what it does; changed, the dish gets its status back', async ({
  page,
}) => {
  await login(page);
  const hachis = await recipe(page, 'Hachis noté e2e', 'again');
  const wok = await recipe(page, 'Wok noté e2e', 'discovery');
  const parts: number[] = [];
  for (const [name, category] of [
    ['Cordon Bleu e2e', 'protein'],
    ['Pâtes e2e', 'starch'],
    ['Haricots verts e2e', 'vegetable'],
  ])
    parts.push((await send(page, 'post', '/components', { name, category })).id);
  await meals(page, {
    1: { recipe_id: hachis },
    2: { component_ids: parts },
    3: { recipe_id: wok },
    8: { recipe_id: wok }, // too old
  });
  await page.goto('/');
  const badge = page.getByTestId('to-rate');
  await expect(badge).toHaveText('3');
  await page.getByRole('link', { name: 'Noter' }).click();
  const left = page.getByTestId('rate-left');
  await expect(left).toHaveText('3 repas à noter, pour mieux choisir les prochains.');
  const rows = page.locator('main li');
  const names = () => rows.locator('h2').allTextContents();
  const plate = 'Cordon Bleu e2e, pâtes e2e et haricots verts e2e';
  const order = ['Hachis noté e2e', plate, 'Wok noté e2e'];
  expect(await names()).toEqual(order);
  await shot(page, 'noter');
  const row = (name: string) => rows.filter({ hasText: name });

  // Nothing moves while rating; the counters follow.
  await row(order[0]).getByRole('button', { name: 'Plus jamais' }).click();
  await expect(row(order[0])).toContainText('Ne sera plus proposé');
  await expect(left).toContainText('2 repas');
  await expect(badge).toHaveText('2');
  expect(await names()).toEqual(order);
  expect((await statusOf(page, hachis))[0]).toBe('failed');
  // A plate: no field. By keyboard alone, the focus goes on from there.
  await row(plate).getByRole('button', { name: 'À améliorer' }).focus();
  await page.keyboard.press('Enter');
  await expect(row(plate)).toContainText('Pas gardée, peut revenir');
  await expect(row(plate).getByRole('textbox')).toHaveCount(0);
  await expect(row(plate).getByRole('button', { name: /^Changer/ })).toBeFocused();
  await row(order[2]).getByRole('button', { name: 'À améliorer' }).click();
  await expect(left).toHaveText('Tout est noté, merci.');
  await expect(badge).toHaveCount(0);
  await row(order[2]).getByLabel('Quoi changer la prochaine fois ?').fill('Moins de soja');
  await shot(page, 'noter-reponses');
  await row(order[2]).getByRole('button', { name: 'Enregistrer' }).click();
  await expect.poll(() => statusOf(page, wok)).toEqual(['improve', 'Moins de soja']);

  await page.getByRole('tab', { name: 'Déjà notés' }).click();
  await expect(rows).toHaveCount(3);
  await expect(row(order[2])).toContainText('La prochaine fois : Moins de soja');
  await shot(page, 'noter-deja');
  await page.getByRole('tab', { name: 'À noter' }).click();
  await expect(rows).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Tout est noté' })).toBeVisible();
  await shot(page, 'noter-rien');

  // Opened again later: « never again » was a mistake, the dish was not even cooked.
  await page.reload();
  await page.getByRole('tab', { name: 'Déjà notés' }).click();
  await row(order[0])
    .getByRole('button', { name: /^Changer/ })
    .click();
  await expect(row(order[0]).getByRole('button', { name: 'Plus jamais' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await row(order[0]).getByRole('button', { name: 'Pas cuisiné' }).click();
  await expect(row(order[0]).getByRole('button', { name: /^Changer/ })).toBeVisible();
  expect((await statusOf(page, hachis))[0]).toBe('again');
  // Left without an answer: the former one stays.
  await row(plate)
    .getByRole('button', { name: /^Changer/ })
    .click();
  await page.reload();
  await page.getByRole('tab', { name: 'Déjà notés' }).click();
  await expect(row(plate)).toContainText('À améliorer');
});

test('R-RATE-01: on an iPhone, one tap is enough; both sizes, by day and by night', async ({ page }) => {
  await login(page);
  const a = await recipe(page, 'Curry du soir e2e', 'discovery');
  const b = await recipe(page, 'Gratin de courgettes au chèvre et au thym e2e', 'again');
  await meals(page, { 1: { recipe_id: a }, 2: { recipe_id: b } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/noter'); // the notification opens this page
  await expect(page.getByTestId('rate-left')).toContainText('2 repas à noter');
  const first = page.locator('main li').first();
  const box = await first.getByRole('button', { name: 'À refaire' }).boundingBox();
  expect(box?.height).toBe(68);
  await shot(page, 'noter-iphone');
  await first.getByRole('button', { name: 'À refaire' }).click();
  await expect(first).toContainText('Proposé en priorité');
  expect((await statusOf(page, a))[0]).toBe('again');
  await page.getByRole('tab', { name: 'Déjà notés' }).click();
  await shot(page, 'noter-iphone-deja');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/noter');
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await expect(page.locator('main li')).toHaveCount(1);
  await shot(page, 'noter-nuit');
});
