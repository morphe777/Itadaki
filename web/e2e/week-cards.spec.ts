import { expect, type Page, test } from '@playwright/test';
import { login } from './helpers';

/** The week as the API gives it, changed on its way to the page: the fake AI makes neither remarks nor countries. */
async function changeWeek(page: Page, change: (week: Record<string, unknown>) => void) {
  await page.route('**/api/weeks/by-date/**', async (route) => {
    const response = await route.fetch();
    const week = await response.json();
    change(week);
    await route.fulfill({ response, json: week });
  });
}

test('R-MENU-09: one short line per remark, the details on hover and in a window; cards as high as the table', async ({
  page,
}) => {
  const remarks = [...Array(30).keys()].map((i) => ({
    position: 0,
    short: `Remarque ${i + 1}`,
    text: `Phrase complète numéro ${i + 1}, avec le plat, la raison et ce qu'il faudrait changer sur ce repas.`,
  }));
  await changeWeek(page, (w) => {
    w.engine_remarks = remarks;
  });
  await login(page);
  const card = page.getByTestId('engine-says');
  const lines = card.getByTestId('remark');
  await expect(lines.first()).toContainText('Remarque 1');
  for (const width of [1440, 1100]) {
    await page.setViewportSize({ width, height: 1000 });
    const table = await page.getByTestId('week-grid').boundingBox();
    const first = await page.getByTestId('ready-card').boundingBox();
    const last = await card.boundingBox();
    if (!table || !first || !last) throw new Error('not visible');
    expect(Math.abs(first.y - table.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(last.y + last.height - table.y - table.height)).toBeLessThanOrEqual(1);
    // The same room between the cards, which share out the height left.
    const boxes = await page
      .locator('aside > section')
      .evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => [r.top, r.bottom]));
    const gaps = boxes.slice(1).map(([top], i) => top - boxes[i][1]);
    expect(Math.min(...gaps)).toBeGreaterThan(10);
    expect(Math.max(...gaps)).toBeLessThan(20); // neither stuck together nor scattered
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1);
  }
  await expect(lines).toHaveCount(3);
  await expect(card.getByTestId('all-remarks')).toHaveText('+ 27 autres, tout voir');
  for (const line of await lines.all()) expect((await line.boundingBox())?.height).toBe(24);
  await lines.first().hover();
  await expect(page.getByRole('tooltip')).toContainText('Phrase complète numéro 1,');
  await lines.first().click();
  const all = page.getByRole('dialog', { name: 'Remarques du moteur' });
  await expect(all.getByRole('listitem')).toHaveCount(30);
  await expect(all.getByText('Phrase complète numéro 30,')).toBeVisible();
});

test('world tour: the top 3 on one line, any country when its colour is pointed at', async ({ page }) => {
  const served = ['JP', 'JP', 'JP', 'FR', 'FR', 'IT', 'IT', 'MA'];
  await changeWeek(page, (w) => {
    (w.slots as Record<string, unknown>[]).forEach((s, i) => {
      if (served[i]) Object.assign(s, { covered: true, fixed: `Plat ${i}`, country: served[i] });
    });
  });
  await login(page);
  const world = page.getByTestId('world');
  const top = world.getByTestId('world-top').getByRole('listitem');
  await expect(top).toHaveCount(3);
  const ys = await Promise.all((await top.all()).map(async (x) => (await x.boundingBox())?.y));
  expect(new Set(ys).size).toBe(1);
  await expect(world.getByTestId('world-top')).not.toContainText('Maroc');
  await world.getByTestId('world-segment').last().hover();
  await expect(page.getByRole('tooltip')).toContainText(/Maroc.*1 recette/);
  await world.getByTestId('world-segment').first().hover();
  await expect(page.getByRole('tooltip').filter({ hasText: 'Japon' })).toContainText('3 recettes');
});

test('engine follow-up: four steps on one line, without « Fin »', async ({ page }) => {
  const now = new Date().toISOString();
  await changeWeek(page, (w) => {
    w.last_run = {
      ...{ id: 1, status: 'running', iterations: 1, error: '', step: 'critique', turn: 1, max_turns: 3 },
      ...{ step_started_at: now, started_at: now, finished_at: null },
    };
  });
  await login(page);
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 1000 });
    const card = page.getByTestId('engine-card');
    const steps = card.getByRole('listitem');
    await expect(steps).toHaveText(['Plats', 'Menu', 'Règles', 'Relecture']);
    const ys = await Promise.all((await steps.all()).map(async (x) => (await x.boundingBox())?.y));
    expect(new Set(ys).size).toBe(1);
    expect(await card.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  }
});

test('the « i » of the week page explains how a week works and what « Rejeter » does', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: 'Comment marche la semaine' }).click();
  const help = page.getByRole('dialog', { name: 'Comment marche la semaine' });
  await expect(help.getByText(/Une découverte n'est plus jamais proposée/)).toBeVisible();
  await expect(help.getByText(/la proposition revient en attente/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
});

test('typical week: a table; a click on a meal sets its dish, seasons, time and profile', async ({
  page,
}) => {
  await login(page);
  await page.getByRole('link', { name: 'Administration' }).click();
  const section = page.locator('section#typicalWeek');
  await expect(section.locator('tbody tr')).toHaveCount(7);
  await expect(section.locator('select')).toHaveCount(0);
  const home = section.getByRole('checkbox', { name: 'Samedi soir : Créneau couvert' });
  await home.check();
  await section.getByRole('button', { name: 'Modifier : Samedi soir' }).click();
  const meal = page.getByRole('dialog', { name: 'Samedi soir' });
  await meal.getByLabel('Temps max (min)', { exact: true }).fill('45');
  await meal.getByRole('button', { name: 'Plaisir' }).click();
  await meal.getByLabel('Repas fixe', { exact: true }).fill('Raclette');
  await expect(meal.getByLabel('Temps max (min)', { exact: true })).toBeHidden(); // fixed all year: nothing to find
  await meal.getByRole('button', { name: 'Hiver' }).click();
  await expect(meal.getByLabel('Temps max (min)', { exact: true })).toHaveValue('45');
  await meal.getByLabel('Repas fixe', { exact: true }).press('Enter');
  await expect(meal).toBeHidden();
  const cell = section.getByRole('button', { name: 'Modifier : Samedi soir' });
  for (const text of ['Raclette', 'Plaisir', '45 min']) await expect(cell).toContainText(text);
  await page.getByTestId('save-config').click();
  await expect(page.getByText('Enregistré.')).toBeVisible();
  const config = await (await page.request.get('/api/config')).json();
  expect(config.typical_week.find((s: { key: string }) => s.key === 'sat-dinner')).toMatchObject({
    ...{ covered: true, fixed: 'Raclette', fixed_seasons: ['winter'], max_minutes: 45, profile: 'treat' },
  });
});

test('week table: long proposals stay in their cell, noon and evening look the same, tags on the line of the country', async ({
  page,
}) => {
  const name =
    'Filet de cabillaud rôti au citron, écrasé de pommes de terre et fenouil braisé aux olives noires';
  await changeWeek(page, (w) => {
    const slots = w.slots as Record<string, unknown>[];
    const base = { kind: 'recipe', recipe_id: null, label: name, country: 'FR', minutes: 30, draft: null };
    const rest = { source: 'known', bonus: false, reason: '', photo_url: '', component_ids: [] };
    w.proposals = [0, 1, 2, 3, 4, 5].map((position) => ({
      ...{ ...base, ...rest, id: 9000 + position, recipe_status: 'validated' },
      ...{ status: position < 4 ? 'proposed' : 'kept', planned_position: position },
    }));
    slots.forEach((s, i) => {
      Object.assign(s, {
        covered: true,
        fixed: '',
        off_track: '',
        proposal_id: i === 4 || i === 5 ? 9000 + i : null,
      });
      Object.assign(s, { profile: i === 4 || i === 5 ? 'sport' : '', guests: 2 });
    });
  });
  await login(page);
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const n of [0, 1, 2, 3]) {
      const cell = await page.getByTestId(`slot-${n}`).boundingBox();
      const proposal = await page.getByTestId(`slot-${n}`).getByTestId('row-proposal').boundingBox();
      const below = await page.getByTestId(`slot-${n + 2}`).boundingBox(); // same column, the day after
      if (!cell || !proposal || !below) throw new Error('not visible');
      expect(cell.y + cell.height).toBeLessThanOrEqual(below.y + 1);
      expect(proposal.y).toBeGreaterThanOrEqual(cell.y);
      expect(proposal.y + proposal.height).toBeLessThanOrEqual(cell.y + cell.height);
    }
    const look = (n: number) =>
      page.getByTestId(`slot-${n}`).evaluate((cell) => {
        const at = cell.getBoundingClientRect();
        return [...cell.querySelectorAll('span')].map((e) => {
          const r = e.getBoundingClientRect();
          return [r.left - at.left, r.width, r.height].map(Math.round);
        });
      });
    expect(await look(5)).toEqual(await look(4)); // an evening and a noon, the same dish
  }
  const placed = page.getByTestId('slot-4');
  const tag = await placed.getByText('Sport').boundingBox();
  const country = await placed.getByText('2 pers.').boundingBox();
  expect(
    Math.abs((tag?.y ?? 0) + (tag?.height ?? 0) / 2 - (country?.y ?? 99) - (country?.height ?? 0) / 2),
  ).toBeLessThan(3);
});

test('tooltips: ours everywhere, never the one of the browser; title, lines, bullets and default apart', async ({
  page,
}) => {
  await login(page);
  for (const path of [
    '/',
    '/courses',
    '/recettes',
    '/recettes?tab=discoveries',
    '/cuisine',
    '/noter',
    '/administration',
  ]) {
    await page.goto(path);
    await page.getByTestId('footer').waitFor();
    await expect(page.locator('main [title], header [title], footer [title]')).toHaveCount(0);
  }
  const help = page.getByRole('button', { name: 'Aide : Même féculent, au plus par semaine' });
  await help.hover();
  const shown = page.locator('[data-radix-popper-content-wrapper]');
  await expect(shown.getByText('Même féculent, au plus par semaine').first()).toBeVisible();
  await expect(shown.locator('ul').first().getByRole('listitem')).toHaveCount(2);
  await expect(shown).not.toContainText('**');
  await expect(help).toHaveAccessibleDescription(
    /^Combien de fois le même féculent peut revenir\. 3 : du riz/,
  );
});

test('administration: the tabs end where the boxes below end', async ({ page }) => {
  await login(page);
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/administration');
    const tabs = await page.getByRole('tablist').first().boundingBox();
    const box = await page.locator('main form section > div').last().boundingBox();
    expect(Math.abs((tabs?.x ?? 0) + (tabs?.width ?? 0) - (box?.x ?? 99) - (box?.width ?? 0))).toBeLessThan(
      2,
    );
  }
});

test('R-PLATE-01: a proposed plate is changed before it is selected, a vegetable taken off in one click', async ({
  page,
}) => {
  const list = [
    ['Steak haché', 'protein'],
    ['Pommes sautées', 'starch'],
    ['Courgettes', 'vegetable'],
    ['Carottes rôties', 'vegetable'],
    ['Haricots verts', 'vegetable'],
  ].map(([name, category], i) => ({ id: 71 + i, name, category, minutes: 20 }));
  await page.route('**/api/components', (route) => route.fulfill({ json: list }));
  await changeWeek(page, (w) => {
    const plate = {
      id: 9100,
      kind: 'plate',
      recipe_id: null,
      label: list.map((c) => c.name).join(' + '),
      country: '',
    };
    const rest = {
      minutes: 20,
      draft: null,
      source: 'known',
      bonus: false,
      reason: '',
      photo_url: '',
      recipe_status: '',
    };
    const place = { status: 'proposed', planned_position: 2, component_ids: list.map((c) => c.id) };
    w.proposals = [{ ...plate, ...rest, ...place }];
    Object.assign((w.slots as object[])[2], { covered: true, fixed: '', off_track: '', proposal_id: null });
  });
  let sent: unknown = null;
  await page.route('**/proposals/9100/components', async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ response: await page.request.get('/api/weeks/by-date/2026-12-22') });
  });
  await login(page);
  const row = page.getByTestId('slot-2').getByTestId('row-proposal');
  await row.getByRole('button', { name: "Modifier l'assiette" }).click();
  const edit = page.getByRole('dialog', { name: "Modifier l'assiette" });
  await expect(edit.getByRole('button', { name: /^Retirer le légume/ })).toHaveCount(3);
  await edit.getByRole('button', { name: 'Retirer le légume 2' }).click();
  await edit.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(edit).toBeHidden();
  expect(sent).toEqual({ component_ids: [71, 72, 73, 75] });
});
