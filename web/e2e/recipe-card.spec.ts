import { expect, type Page, test } from '@playwright/test';
import { login } from './helpers';

// R-CARD, R-STEPS-02, R-COOK-02 to 05: the recipe card, its steps in Markdown, the kitchen and its timers.

const STEPS = [
  "## Préparer\nHacher l'**oignon**, l'**ail** et l'**échalote**. Couper la **carotte** en brunoise très fine et les **pommes de terre** en petits morceaux.",
  "Cuire les **pommes de terre** à l'eau salée environ 20 min.\n> Ou dans du lait, en surveillant le débordement.",
  "## Viande\nFaire revenir la **carotte** 1 min dans 25 g de **beurre**, ajouter l'**oignon**, l'**ail** et l'**échalote**, laisser encore 1 min.",
  'Ajouter le **bœuf haché**, saler, poivrer et cuire 10 min en remuant.',
  '## Purée et montage\nÉcraser les **pommes de terre** au presse-purée, ajouter 50 g de **beurre**, le **lait**, la **crème**, la **muscade** et saler. Mélanger rapidement.',
  'Mettre la viande dans un plat à gratin, recouvrir de purée, parsemer de **gruyère**.',
  'Passer 10 min au four très chaud, puis 2 min sous le gril.',
];
const INGREDIENTS: [string, string, number, string][] = [
  ['Pomme de terre', 'pour la purée', 1000, 'g'],
  ['Lait', 'pour la purée', 20, 'cl'],
  ['Crème', 'pour la purée', 1, 'c. à s.'],
  ['Beurre', '50 g purée, 25 g viande', 75, 'g'],
  ['Muscade', '', 1, 'c. à c.'],
  ['Gruyère râpé', '', 100, 'g'],
  ['Bœuf haché', '', 500, 'g'],
  ['Oignon', 'haché', 1, 'pièce'],
  ['Échalote', 'hachée', 1, 'pièce'],
  ['Ail', 'haché', 2, 'gousse'],
  ['Carotte', 'en brunoise très fine', 1, 'pièce'],
  ['Sel', '', 2, 'c. à c.'],
  ['Poivre', '', 1, 'c. à c.'],
];
const HACHIS = {
  name: 'Hachis du dimanche',
  base_servings: 4,
  status: 'improve',
  to_change: 'Ne pas mettre de ketchup',
  description:
    "Bœuf haché revenu aux oignons, ail et carotte, couvert d'une purée de pommes de terre maison et de gruyère, gratiné au four.",
  tags: ['Gratin', 'Classique français', 'Famille'],
  country: 'FR',
  prep_minutes: 25,
  cook_minutes: 45,
  effort: 'normal',
  notes: "Idées d'amélioration : sauce tomate dans la viande.",
  source_url: 'https://www.recettes.example.test/hachis',
  ingredients: INGREDIENTS.map(([name, detail, quantity, unit]) => ({ name, detail, quantity, unit })),
  steps: STEPS,
};

async function shot(page: Page, name: string) {
  if (process.env.SHOTS)
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: 'disabled' });
}
async function night(page: Page, on: boolean) {
  await page.evaluate((x) => {
    document.documentElement.dataset.theme = x ? 'dark' : 'light';
  }, on);
}
async function recipe(page: Page, body: object = HACHIS) {
  const { name } = body as { name: string };
  const all = await (await page.request.get('/api/recipes')).json();
  const known = all.find((r: { name: string }) => r.name === name);
  if (known) return known;
  const made = await page.request.post('/api/recipes', { data: body });
  expect(made.ok()).toBe(true);
  return made.json();
}
const read = async (page: Page, id: number) => (await page.request.get(`/api/recipes/${id}`)).json();
async function open(page: Page, r: { id: number; name: string }) {
  await page.goto(`/recettes?open=${r.id}`);
  const card = page.getByRole('dialog', { name: r.name });
  await expect(card).toBeVisible();
  return card;
}

test.describe('R-CARD', () => {
  test.use({ viewport: { width: 1440, height: 1050 } });

  test('R-CARD-01: the card shows the whole recipe, and saving it untouched loses nothing', async ({
    page,
  }) => {
    await login(page);
    const r = await recipe(page);
    const card = await open(page, r);
    await expect(card.getByLabel('Nom', { exact: true })).toHaveValue(r.name);
    await expect(card.getByLabel('À changer', { exact: false })).toHaveValue('Ne pas mettre de ketchup');
    await expect(card.getByTestId('total-time')).toHaveText('1 h 10');
    await expect(card.getByRole('link', { name: 'recettes.example.test' })).toHaveAttribute(
      'target',
      '_blank',
    );
    const steps = card.getByTestId('steps-preview');
    await expect(steps.locator('li')).toHaveCount(7);
    await expect(steps).toContainText('Viande');
    await expect(steps.locator('[data-duration]')).toHaveText([
      '20 min',
      '1 min',
      '1 min',
      '10 min',
      '10 min',
      '2 min',
    ]);
    await shot(page, 'fiche');
    await night(page, true);
    await shot(page, 'fiche-nuit');
    await night(page, false);
    await card.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(card).toBeHidden();
    const after = await read(page, r.id);
    expect({ ...after, updated_at: '' }).toEqual({ ...r, updated_at: '' });
  });

  test('R-CARD-02: people, effort, status and equipment are changed on the card, the quantities stay', async ({
    page,
  }) => {
    await login(page);
    const config = await (await page.request.get('/api/config')).json();
    const many = Array.from({ length: 15 }, (_, n) => `Appareil très long numéro ${n + 1}`);
    await page.request.put('/api/config', { data: { ...config, equipment: [...config.equipment, ...many] } });
    const r = await recipe(page, { ...HACHIS, name: 'Hachis à régler' });
    const card = await open(page, r);
    const potatoes = card.getByRole('textbox', { name: 'Quantité' }).first();
    await card.getByRole('button', { name: 'Une personne de plus' }).click();
    await card.getByRole('button', { name: 'Une personne de plus' }).click();
    await expect(card.getByTestId('servings')).toHaveText('6');
    await expect(potatoes).toHaveValue('1000');
    // A click on the effort already chosen clears it.
    await card.getByRole('button', { name: 'Normal' }).click();
    await expect(card.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'false');
    // Another status hides what is to be changed, and keeps it.
    await card.getByRole('button', { name: /^Statut/ }).click();
    await shot(page, 'fiche-statut');
    await page.getByRole('menuitem', { name: /^À refaire/ }).click();
    await expect(card.getByLabel('À changer', { exact: false })).toHaveCount(0);
    await card.getByRole('button', { name: 'Choisir les équipements' }).click();
    for (const name of many) await page.getByRole('checkbox', { name, exact: true }).check();
    await shot(page, 'fiche-equipements');
    await page.keyboard.press('Escape');
    await expect(card).toBeVisible(); // Escape closes the list only
    await expect(card.getByTestId('equipment')).toHaveCount(3);
    await expect(card.getByText('+12')).toBeVisible();
    const tops = await card
      .getByTestId('equipment')
      .evaluateAll((all) => all.map((e) => e.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
    await card.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(card).toBeHidden();
    const after = await read(page, r.id);
    expect(after).toMatchObject({ base_servings: 6, effort: '', status: 'again', to_change: r.to_change });
    expect(after.equipment).toHaveLength(15);
    expect(after.ingredients).toEqual(r.ingredients);
    await page.request.put('/api/config', { data: config });
  });

  test('R-STEPS-02: steps written in Markdown, shown as in the kitchen; HTML stays a text; notes in their tab', async ({
    page,
  }) => {
    await login(page);
    const r = await recipe(page, { ...HACHIS, name: 'Hachis à écrire', notes: '' });
    const card = await open(page, r);
    await card.getByTestId('steps-preview').getByText('Hacher').click(); // a click in the preview: writing
    const field = card.getByLabel('Étapes (une par ligne)');
    await expect(field).toHaveValue(STEPS.join('\n'));
    await shot(page, 'fiche-ecriture');
    await field.fill('## Un\n1. <script>alert(1)</script> **bœuf** 5 min\n- puce\n> conseil\nDeux');
    await card.getByRole('tab', { name: 'Notes' }).click();
    await card.getByLabel('Notes, tests et améliorations').fill('Très bon.');
    await shot(page, 'fiche-notes');
    await card.getByRole('tab', { name: /^Étapes/ }).click(); // what was typed is still there
    await expect(field).toHaveValue(/puce/);
    await expect(card.getByRole('img', { name: 'contient du texte' })).toBeVisible();
    await card.getByRole('button', { name: 'Aperçu' }).click();
    const steps = card.getByTestId('steps-preview');
    await expect(steps.locator('li')).toHaveCount(2);
    await expect(steps).toContainText('<script>alert(1)</script> bœuf 5 min');
    await expect(steps).toContainText('Astuce : conseil');
    await card.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(card).toBeHidden();
    const after = await read(page, r.id);
    expect(after.steps).toEqual([
      '## Un\n<script>alert(1)</script> **bœuf** 5 min\n- puce\n> conseil',
      'Deux',
    ]);
    expect(after.notes).toBe('Très bon.');
  });

  test('R-CARD-03: the photo is changed with the mouse and from the keyboard', async ({ page }) => {
    await login(page);
    const r = await recipe(page, { ...HACHIS, name: 'Hachis en photo' });
    const card = await open(page, r);
    const tile = card.getByTestId('recipe-photo');
    await expect(tile.getByRole('button')).toHaveText(['Ajouter', 'Chercher en ligne']);
    await tile
      .locator('input[type=file]')
      .setInputFiles(new URL('./fixtures/dish.png', import.meta.url).pathname);
    const change = tile.getByRole('button', { name: 'Changer la photo' });
    const veil = change.locator('..');
    await page.mouse.move(5, 5);
    await expect(veil).toHaveCSS('opacity', '0');
    await tile.hover();
    await expect(veil).toHaveCSS('opacity', '1');
    await shot(page, 'fiche-photo');
    await page.mouse.move(5, 5);
    await expect(veil).toHaveCSS('opacity', '0');
    await card.getByLabel('Nom', { exact: true }).focus();
    for (let n = 0; n < 20 && !(await change.evaluate((e) => e === document.activeElement)); n++)
      await page.keyboard.press('Tab');
    await expect(veil).toHaveCSS('opacity', '1');
    const found = tile.getByRole('button', { name: 'Retirer la photo' });
    await found.focus();
    await page.keyboard.press('Enter');
    await expect(tile.getByRole('button')).toHaveText(['Ajouter', 'Chercher en ligne']);
  });

  test('R-CARD-04: a low or narrow window scrolls, its name and its actions stay', async ({ page }) => {
    await login(page);
    const r = await recipe(page);
    await page.setViewportSize({ width: 1024, height: 700 });
    const card = await open(page, r);
    await shot(page, 'fiche-1024');
    await page.getByTestId('recipe-card').evaluate((e) => e.scrollTo(0, 500));
    await expect(card.getByRole('button', { name: 'Enregistrer' })).toBeInViewport();
    await expect(card.getByLabel('Nom', { exact: true })).toBeInViewport();
    await shot(page, 'fiche-1024-bas');
    await page.setViewportSize({ width: 1440, height: 700 });
    await shot(page, 'fiche-basse');
  });
});

test.describe('R-CARD on a touch screen', () => {
  test.use({ viewport: { width: 1194, height: 834 }, hasTouch: true, isMobile: true });

  test('R-CARD-03: one tap shows what can be done with the photo', async ({ page }) => {
    await login(page);
    await page.evaluate(() => localStorage.setItem('itadaki-display', 'full'));
    const r = await recipe(page, { ...HACHIS, name: 'Hachis en photo' });
    const image = new URL('./fixtures/dish.png', import.meta.url);
    const { readFileSync } = await import('node:fs');
    const put = await page.request.put(`/api/recipes/${r.id}/photo`, {
      data: readFileSync(image),
      headers: { 'content-type': 'image/png' },
    });
    expect(put.ok()).toBe(true);
    const card = await open(page, r);
    const tile = card.getByTestId('recipe-photo');
    const veil = tile.getByRole('button', { name: 'Changer la photo' }).locator('..');
    await expect(veil).toHaveCSS('opacity', '0');
    await tile.tap();
    await expect(veil).toHaveCSS('opacity', '1');
    await shot(page, 'fiche-tactile');
    // Fingers: every button of the card is at least 40 px.
    const small = await card.locator('button:visible').evaluateAll((all) =>
      all
        .map((b) => [b.getAttribute('aria-label') ?? b.textContent, b.getBoundingClientRect()] as const)
        .filter(([, box]) => Math.min(box.width, box.height) < 39.5)
        .map(([name, box]) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`),
    );
    expect(small.filter((s) => !/^(Aide|Retirer )/.test(s))).toEqual([]);
    await tile.getByRole('button', { name: 'Retirer la photo' }).tap();
    await expect(tile.getByRole('button')).toHaveText(['Ajouter', 'Chercher en ligne']);
  });
});

test.describe('R-COOK', () => {
  test.use({ viewport: { width: 1194, height: 834 }, hasTouch: true, isMobile: true });
  const kitchen = (page: Page) => page.getByTestId('kitchen');
  const line = (page: Page, name: string) =>
    kitchen(page).getByRole('listitem').filter({ hasText: name }).first();

  test('R-COOK-02, R-COOK-03: 13 ingredients in sight, quantities for 6, and back', async ({ page }) => {
    await login(page);
    const r = await recipe(page);
    await page.goto(`/cuisine?recipe=${r.id}`);
    await expect(kitchen(page)).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0); // the whole screen
    await expect(line(page, 'Poivre')).toBeInViewport({ ratio: 1 });
    await expect(kitchen(page).getByTestId('cook-planned')).toHaveText('4 dans la recette');
    const back = page.getByRole('button', { name: 'Revenir au nombre du menu' });
    await expect(back).toHaveCount(0);
    await shot(page, 'cuisine');
    for (const _ of [1, 2]) await page.getByRole('button', { name: 'Un convive de plus' }).click();
    await expect(line(page, 'Pomme de terre')).toContainText('1500 g');
    await expect(line(page, 'Oignon')).toContainText('1,5 pièce');
    await expect(line(page, 'Beurre')).toContainText('113 g');
    await expect(line(page, 'Beurre')).toContainText('75 g purée, 38 g viande');
    for (const _ of [1, 2]) await page.getByRole('button', { name: 'Suivante' }).click();
    await expect(page.getByTestId('cook-step')).toHaveText('Viande, étape 3 sur 7');
    await expect(kitchen(page)).toContainText('38 g de beurre');
    await expect(kitchen(page).locator('[data-used]')).toHaveCount(5);
    await shot(page, 'cuisine-6');
    await night(page, true);
    await shot(page, 'cuisine-nuit');
    await night(page, false);
    await page.reload(); // the step and the people are in the address
    await expect(page.getByTestId('cook-step')).toHaveText('Viande, étape 3 sur 7');
    await expect(page.getByTestId('cook-guests')).toHaveText('6');
    await back.click();
    await expect(line(page, 'Pomme de terre')).toContainText('1000 g');
    await expect(line(page, 'Beurre')).toContainText('50 g purée, 25 g viande');
    await expect(back).toHaveCount(0);
    expect((await read(page, r.id)).base_servings).toBe(4);
    await page.setViewportSize({ width: 834, height: 1194 });
    await shot(page, 'cuisine-debout');
    const step = await page.getByTestId('cook-step').boundingBox();
    const list = await line(page, 'Pomme de terre').boundingBox();
    expect(step?.y).toBeLessThan(list?.y ?? 0);
  });

  test('R-COOK-04, R-COOK-05: named timers, seen from every step, every page, and after a reload', async ({
    page,
  }) => {
    await page.clock.install();
    await login(page);
    const r = await recipe(page);
    await page.goto(`/cuisine?recipe=${r.id}&step=3`);
    const launch = page.getByRole('button', { name: /^Lancer/ });
    await expect(launch).toHaveText([
      'Lancer 1 minFaire revenir la carotte dans 25 g de beurre',
      'Lancer 1 minOignon : laisser encore',
    ]);
    await launch.first().click();
    await expect(launch).toHaveCount(1);
    await page.getByRole('button', { name: 'Précédente' }).click();
    await launch.click(); // 20 min
    await page.getByRole('button', { name: 'Suivante' }).click();
    await page.getByRole('button', { name: 'Suivante' }).click();
    const timers = page.getByTestId('timer');
    await expect(timers).toHaveCount(2);
    await expect(timers.first()).toContainText('Faire revenir la carotte'); // the first to end
    await expect(timers.nth(1)).toContainText("Cuire les pommes de terre à l'eau salée");
    await expect(timers.nth(1)).toContainText('Préparer, étape 2');
    await shot(page, 'cuisine-minuteurs');
    // Left, then reloaded: they go on.
    await page.goto('/noter');
    const pill = page.getByTestId('timer-pill');
    await expect(pill).toContainText('Faire revenir la carotte');
    await expect(pill).toContainText('+1');
    await shot(page, 'minuteur-pastille');
    await pill.click();
    await expect(page.getByTestId('cook-step')).toHaveText('Viande, étape 3 sur 7');
    // Stopping one asks first, and leaves the other.
    await page.getByRole('button', { name: /^Arrêter le minuteur : Cuire/ }).click();
    await expect(timers).toHaveCount(2);
    await page.getByRole('button', { name: /^Confirmer l'arrêt : Cuire/ }).click();
    await expect(timers).toHaveCount(1);
    // On any page, the alarm says which one has ended; Escape does not answer it.
    await page.goto('/recettes');
    await expect(pill).toBeVisible();
    await page.clock.runFor(61_000);
    const alarm = page.getByTestId('alarm');
    await expect(alarm).toContainText('Minuteur de 1 min terminé');
    await expect(alarm.getByRole('heading')).toHaveText('Faire revenir la carotte dans 25 g de beurre');
    await expect(alarm).toContainText('Viande, étape 3 sur 7');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(alarm).toBeVisible();
    await alarm.getByRole('button', { name: 'Une minute de plus' }).click();
    await alarm.getByRole('button', { name: 'Encore 3 min' }).click();
    await expect(alarm).toHaveCount(0);
    await expect(pill).toContainText('Faire revenir la carotte');
    await page.clock.runFor(181_000);
    await expect(alarm.getByRole('button', { name: 'Encore 2 min' })).toBeVisible(); // back to 2 each time
    await alarm.getByRole('button', { name: "Voir l'étape" }).click();
    await expect(alarm).toHaveCount(0);
    await expect(page.getByTestId('cook-step')).toHaveText('Viande, étape 3 sur 7');
    await expect(launch).toHaveCount(2);
  });

  test('R-COOK-05: two alarms are two cards, the sound goes on until the last one is answered', async ({
    page,
  }) => {
    await page.clock.install();
    await login(page);
    const r = await recipe(page);
    await page.addInitScript(() => {
      const w = window as unknown as { rings: number };
      w.rings = 0;
      navigator.vibrate = () => {
        w.rings += 1;
        return true;
      };
    });
    await page.goto(`/cuisine?recipe=${r.id}&step=3`);
    const launch = page.getByRole('button', { name: /^Lancer/ });
    await launch.first().click();
    await launch.first().click();
    const rings = () => page.evaluate(() => (window as unknown as { rings: number }).rings);
    expect(await rings()).toBe(0);
    await page.clock.runFor(62_000);
    const alarms = page.getByTestId('alarm');
    await expect(alarms).toHaveCount(2);
    await shot(page, 'cuisine-deux-alarmes');
    await alarms.first().getByRole('button', { name: "Arrêter l'alarme" }).click();
    await expect(alarms).toHaveCount(1);
    await expect(alarms).toContainText('Oignon : laisser encore');
    const before = await rings();
    await page.clock.runFor(6_000);
    expect((await rings()) - before).toBeGreaterThanOrEqual(3);
    await alarms.getByRole('button', { name: "Arrêter l'alarme" }).click();
    await expect(alarms).toHaveCount(0);
    const after = await rings();
    await page.clock.runFor(6_000);
    expect(await rings()).toBe(after);
  });

  test('R-COOK-03: a plate is grouped by component, its timers have its name', async ({ page }) => {
    await login(page);
    const ids: number[] = [];
    for (const [name, category, preparation, quantity, unit] of [
      ['Cordon bleu e2e', 'protein', 'Cuire au four 14 min à 210 °C.', 1, 'pièce'],
      ['Noisettes e2e', 'starch', 'Cuire au four 15 min à 220 °C, en remuant à mi-cuisson.', 125, 'g'],
      ['Haricots e2e', 'vegetable', 'Faire revenir à la poêle pendant 5 min', 150, 'g'],
    ] as const) {
      const made = await page.request.post('/api/components', {
        data: { name, category, preparation, ingredients: [{ name, quantity_per_person: quantity, unit }] },
      });
      ids.push((await made.json()).id);
    }
    const w = await (await page.request.post('/api/weeks/by-date/2027-09-07')).json();
    const url = `/api/weeks/${w.id}`;
    const added = await (
      await page.request.post(`${url}/proposals`, { data: { component_ids: ids } })
    ).json();
    const plate = added.proposals.at(-1);
    const slot = added.slots.find(
      (s: { covered: boolean; proposal_id: null }) => s.covered && !s.proposal_id,
    );
    await page.request.patch(`${url}/slots/${slot.id}`, { data: { proposal_id: plate.id, guests: 4 } });
    await page.goto(`/cuisine?week=${w.id}&slot=${slot.id}`);
    await expect(page.getByTestId('cook-planned')).toHaveText('4 au menu');
    await expect(page.getByTestId('cook-step')).toHaveText('Cordon bleu e2e, étape 1 sur 3');
    await expect(kitchen(page).locator('[data-used]')).toContainText('4 pièces');
    await page.getByRole('button', { name: 'Lancer 14 min' }).click();
    await page.getByRole('button', { name: 'Suivante' }).click();
    await page.getByRole('button', { name: 'Lancer 15 min' }).click();
    await page.getByRole('button', { name: 'Suivante' }).click();
    await expect(page.getByRole('button', { name: 'Lancer 5 min' })).toContainText(
      'Haricots e2e, faire revenir à la poêle',
    );
    await expect(page.getByTestId('timer').first()).toContainText('Cordon bleu e2eCuire au four à 210 °C');
    await expect(page.getByRole('button', { name: 'Suivante' })).toBeDisabled();
    await shot(page, 'cuisine-assiette');
    await page.setViewportSize({ width: 834, height: 1194 });
    await shot(page, 'cuisine-assiette-debout');
  });
});
