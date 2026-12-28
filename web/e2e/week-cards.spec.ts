import { expect, type Page, test } from '@playwright/test';
import { login } from './helpers';

/** The week as the API gives it, changed on its way to the page: the fake AI makes neither remarks nor countries. */
/** The week as if it started on Tuesday 22 December 2026, whatever the day the tests run. */
function from22December(week: Record<string, unknown>) {
  const days = Date.parse('2026-12-22') - Date.parse(week.start_date as string);
  const moved = JSON.stringify(week).replace(
    /"\d{4}-\d{2}-\d{2}"/g,
    (d) => `"${new Date(Date.parse(d.slice(1, -1)) + days).toISOString().slice(0, 10)}"`,
  );
  Object.assign(week, JSON.parse(moved));
}

async function changeWeek(page: Page, change: (week: Record<string, unknown>) => void) {
  await page.route('**/api/weeks/by-date/**', async (route) => {
    const response = await route.fetch();
    const week = await response.json();
    change(week);
    await route.fulfill({ response, json: week });
  });
}

test('R-MENU-09: one short line per remark, the details on hover and in place; each card as high as its content', async ({
  page,
}) => {
  const remarks = [...Array(30).keys()].map((i) => ({
    position: 0,
    short: `Remarque ${i + 1}`,
    text: `Remarque ${i + 1}`,
    detail: `Phrase complète numéro ${i + 1}, avec le plat, la raison et ce qu'il faudrait changer sur ce repas.`,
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
    if (!table || !first) throw new Error('not visible');
    expect(Math.abs(first.y - table.y)).toBeLessThanOrEqual(1);
    // The same room between the cards, and none left over inside them, whatever the height of the table.
    const boxes = await page.locator('aside > section').evaluateAll((all) =>
      all.map((e) => {
        const r = e.getBoundingClientRect();
        const content = (e.lastElementChild as Element).getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, spare: r.bottom - content.bottom };
      }),
    );
    expect(boxes).toHaveLength(4);
    for (const [i, x] of boxes.entries()) {
      expect(x.spare).toBeLessThan(20); // its padding
      if (i > 0) expect(Math.abs(x.top - boxes[i - 1].bottom - 14)).toBeLessThan(1);
    }
  }
  await expect(lines).toHaveCount(3);
  await expect(card.getByTestId('all-remarks')).toHaveText('+ 27 autres');
  for (const line of await lines.all()) expect((await line.boundingBox())?.height).toBe(24);
  await lines.first().hover();
  await expect(page.getByRole('tooltip')).toContainText('Phrase complète numéro 1,');
  // Unfolded in place: the whole column, instead of the three other cards.
  await card.getByTestId('all-remarks').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('aside > section')).toHaveCount(1);
  await expect(card.getByTestId('remark-type')).toHaveCount(30);
  const grid = await page.getByTestId('week-grid').boundingBox();
  const whole = await card.boundingBox();
  if (!grid || !whole) throw new Error('not visible');
  expect(Math.abs(whole.y - grid.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(whole.height - grid.height)).toBeLessThanOrEqual(1);
  await card.getByText('Phrase complète numéro 30,').scrollIntoViewIfNeeded();
  await card.getByTestId('fold-remarks').click();
  await expect(page.locator('aside > section')).toHaveCount(4);
});

test('R-MENU-09: the remarks are grouped by type, each with its meals', async ({ page }) => {
  await changeWeek(page, (w) => {
    from22December(w);
    const one = (position: number, short: string) => ({
      position,
      short,
      text: `${position} ${short}`,
      detail: `**Carotte ${position}**, hors saison.`,
    });
    w.engine_remarks = [
      one(0, 'Trop long'),
      one(1, 'Hors saison'),
      one(3, 'Hors saison'),
      one(2, 'Servi il y a peu'),
      one(0, 'Peu de légumes'),
      one(4, 'Peu de légumes'),
      one(4, ''),
    ];
  });
  await login(page);
  const card = page.getByTestId('engine-says');
  await expect(card.getByRole('heading')).toHaveText('Le moteur signale · 7');
  await expect(card.getByTestId('remark').nth(1)).toHaveText('Hors saison · Mer. 23 midi, Jeu. 24 midi');
  await expect(card.getByTestId('all-remarks')).toHaveText('+ 3 autres'); // the remarks that are not shown
  // Unfolded, the meals of the remark under the pointer light up in the table.
  const lit = page.locator('[data-pointed]');
  const positions = () => lit.evaluateAll((all) => all.map((e) => e.getAttribute('data-testid')));
  await card.getByTestId('remark').nth(1).click();
  const types = card.getByTestId('remark-type');
  await expect(types).toHaveCount(5);
  await expect(types.nth(4).getByRole('heading')).toHaveText("Avis de l'IA"); // no few words for it
  const line = types.nth(1).getByTestId('remark-line').nth(1);
  await expect(line).toHaveText('Jeu 24 midi Carotte 3, hors saison.');
  await expect(line.locator('strong')).toHaveText(['Jeu 24 midi', 'Carotte 3']);
  await types.nth(1).getByRole('heading').hover();
  expect(await positions()).toEqual(['slot-1', 'slot-3']);
  await line.hover();
  expect(await positions()).toEqual(['slot-3']);
  if (process.env.SHOTS)
    await page.screenshot({
      path: `${process.env.SHOTS}/lit.png`,
      clip: { x: 0, y: 0, width: 1440, height: 780 },
    });
  if (process.env.SHOTS)
    await page.screenshot({
      path: `${process.env.SHOTS}/remarks.png`,
      clip: { x: 0, y: 0, width: 1440, height: 780 },
    });
  await page.mouse.move(5, 5);
  await expect(lit).toHaveCount(0);
});

test('R-ENG-03: « Annuler » ends the search at once, whatever the server is doing', async ({ page }) => {
  let over = false;
  await changeWeek(page, (w) => {
    const now = new Date().toISOString();
    w.last_run = {
      ...{
        id: 1,
        status: over ? 'cancelled' : 'running',
        iterations: 1,
        error: '',
        step: 'compose',
        turn: 1,
      },
      ...{ max_turns: 3, step_started_at: now, started_at: now, finished_at: null },
    };
  });
  let answer = () => {};
  const held = new Promise<void>((done) => {
    answer = done;
  });
  await page.route('**/engine/cancel', async (r) => {
    await held;
    over = true;
    await r.fulfill({ json: { cancelled: true } });
  });
  await login(page);
  await expect(page.getByTestId('engine-card')).toBeVisible();
  await page.getByTestId('engine-cancel').click();
  await expect(page.getByTestId('engine-card')).toBeHidden({ timeout: 1000 }); // the server has not answered yet
  answer();
  await expect(page.getByText('Calcul arrêté')).toBeVisible();
  await expect(page.getByTestId('run-engine')).toBeEnabled();
  await expect(page.getByTestId('engine-card')).toBeHidden();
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
  await expect(help.getByText(/pour en garder une, la sélectionner avant/)).toBeVisible(); // R-MENU-01
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
});

test('typical week: a table that says everything; a click on a meal sets its dish, seasons, time, effort, profile and leftovers', async ({
  page,
}) => {
  await login(page);
  await page.getByRole('link', { name: 'Administration' }).click();
  const section = page.locator('section#typicalWeek');
  await expect(section.locator('tbody tr')).toHaveCount(7);
  await expect(section.locator('select')).toHaveCount(0);
  const home = section.getByRole('checkbox', { name: 'Samedi soir : Créneau couvert' });
  await home.check();
  // Every value is shown, the default ones too.
  const summary = section.getByRole('button', { name: 'Modifier : Samedi soir' });
  for (const text of ['À trouver', 'Sans limite', 'Élaboré', 'Normal'])
    await expect(summary).toContainText(text);
  await section.getByRole('button', { name: 'Modifier : Samedi soir' }).click();
  const meal = page.getByRole('dialog', { name: 'Samedi soir' });
  await meal.getByLabel('Temps max (min)', { exact: true }).fill('45');
  await meal.getByRole('button', { name: 'Simple' }).click();
  await meal.getByRole('button', { name: 'Plaisir' }).click();
  await meal.getByLabel('Restes pour (personnes)', { exact: true }).fill('2');
  await expect(meal.getByText(/^Convives : \d+, d'après les présences/)).toBeVisible(); // told, not set here
  if (process.env.SHOTS) await meal.screenshot({ path: `${process.env.SHOTS}/meal.png` });
  await meal.getByLabel('Repas fixe', { exact: true }).fill('Raclette');
  await expect(meal.getByLabel('Temps max (min)', { exact: true })).toBeHidden(); // fixed all year: nothing to find
  await meal.getByRole('button', { name: 'Hiver' }).click();
  await expect(meal.getByLabel('Temps max (min)', { exact: true })).toHaveValue('45');
  await meal.getByLabel('Repas fixe', { exact: true }).press('Enter');
  await expect(meal).toBeHidden();
  const cell = section.getByRole('button', { name: 'Modifier : Samedi soir' });
  for (const text of ['Raclette', 'Plaisir', '45 min', 'Simple', '+ 2 restes'])
    await expect(cell).toContainText(text);
  await page.getByTestId('save-config').click();
  await expect(page.getByText('Enregistré.')).toBeVisible();
  const config = await (await page.request.get('/api/config')).json();
  expect(config.typical_week.find((s: { key: string }) => s.key === 'sat-dinner')).toMatchObject({
    ...{ covered: true, fixed: 'Raclette', fixed_seasons: ['winter'], max_minutes: 45, profile: 'treat' },
    ...{ max_effort: 'simple', leftovers: 2 },
  });
});

test('a window opened with the mouse never opens a tooltip by itself, nor when it closes', async ({
  page,
}) => {
  await login(page);
  await page.getByRole('link', { name: 'Administration' }).click();
  const section = page.locator('section#typicalWeek');
  await section.getByRole('checkbox', { name: 'Jeudi soir : Créneau couvert' }).check();
  const cell = section.getByRole('button', { name: 'Modifier : Jeudi soir' });
  const tooltip = page.getByRole('tooltip');
  await cell.click();
  const meal = page.getByRole('dialog', { name: 'Jeudi soir' });
  await expect(meal).toBeVisible();
  await page.waitForTimeout(900); // longer than the delay of a tooltip
  await expect(tooltip).toHaveCount(0);
  // The « i »: opens on hover, closes when the pointer leaves, also after a click.
  const hint = meal.getByRole('button', { name: /Repas fixe/ });
  for (const click of [false, true]) {
    await hint.hover();
    await expect(tooltip).toBeVisible();
    if (click) await hint.click();
    await expect(tooltip).toBeVisible();
    await meal.getByText('Jeudi soir').hover();
    await expect(tooltip).toHaveCount(0);
  }
  await page.mouse.click(5, 5); // outside: closes, the focus goes back
  await expect(meal).toBeHidden();
  await page.waitForTimeout(900);
  await expect(tooltip).toHaveCount(0);
});

test('meal profiles: created in Administration, offered in the typical week, deleted', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Administration' }).click();
  const section = page.locator('section#profiles');
  const rows = section.getByTestId('profile-row');
  await expect(rows).toHaveCount(3);
  await section.getByRole('button', { name: 'Ajouter un profil' }).click();
  await rows.nth(3).getByLabel('Nom', { exact: true }).fill('Apéro');
  await rows.nth(3).getByLabel("Consigne pour l'IA", { exact: true }).fill('À partager avec les doigts.');
  await rows.nth(3).getByRole('button', { name: 'Icône : Apéro' }).click();
  await page.getByRole('button', { name: 'party' }).click();
  await page.keyboard.press('Escape');
  const typical = page.locator('section#typicalWeek');
  await typical.getByRole('checkbox', { name: 'Vendredi soir : Créneau couvert' }).check();
  await typical.getByRole('button', { name: 'Modifier : Vendredi soir' }).click();
  await page.getByRole('dialog', { name: 'Vendredi soir' }).getByRole('button', { name: 'Apéro' }).click();
  await page.keyboard.press('Escape');
  if (process.env.SHOTS) {
    await typical.screenshot({ path: `${process.env.SHOTS}/typical.png` });
    await section.screenshot({ path: `${process.env.SHOTS}/profiles.png` });
  }
  await page.getByTestId('save-config').click();
  await expect(page.getByText('Enregistré.')).toBeVisible();
  const read = async () => (await page.request.get('/api/config')).json();
  const saved = (await read()).profiles[3];
  expect(saved).toMatchObject({ name: 'Apéro', icon: 'party', instruction: 'À partager avec les doigts.' });
  await section.getByRole('button', { name: 'Supprimer : Apéro' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
  await expect(typical.getByRole('button', { name: 'Modifier : Vendredi soir' })).not.toContainText('Apéro');
  await page.getByTestId('save-config').click();
  await expect.poll(async () => (await read()).profiles.length).toBe(3);
});

test('week table: long proposals stay in their cell, noon and evening look the same, tags on the line of the country', async ({
  page,
}) => {
  const name =
    'Filet de cabillaud rôti au citron, écrasé de pommes de terre et fenouil braisé aux olives noires';
  await changeWeek(page, (w) => {
    const slots = w.slots as Record<string, unknown>[];
    const base = {
      kind: 'recipe',
      recipe_id: null,
      label: name,
      country: 'FR',
      minutes: 30,
      known_plate: false,
    };
    const rest = { source: 'known', reason: '', photo_url: '', component_ids: [] };
    w.proposals = [0, 1, 2, 3, 4, 5].map((position) => ({
      ...{ ...base, ...rest, id: 9000 + position, recipe_status: 'again' },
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
      known_plate: false,
      source: 'known',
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

/** 13 proposals, some dishes on the table, remarks: every part of the page has something to show. */
async function fullWeek(page: Page) {
  await changeWeek(page, (w) => {
    const names = [
      'Katsudon au porc',
      'Gratin de courgettes',
      'Tajine de poulet aux olives',
      'Ravioli maison',
    ];
    const lands = ['JP', 'FR', 'MA', 'IT'];
    const rest = {
      kind: 'recipe',
      recipe_id: null,
      known_plate: false,
      photo_url: '',
      component_ids: [],
      source: 'known',
    };
    w.proposals = [...Array(18).keys()].map((i) => ({
      ...{ ...rest, id: 9000 + i, label: names[i % 4], country: lands[i % 4], minutes: 30 },
      ...{ reason: 'Rapide, et de saison.', recipe_status: 'again' },
      ...{ status: i < 5 ? 'kept' : 'proposed', planned_position: i },
    }));
    (w.slots as Record<string, unknown>[]).forEach((s, i) => {
      Object.assign(s, { covered: i !== 12, fixed: '', off_track: '', proposal_id: i < 5 ? 9000 + i : null });
      Object.assign(s, { country: i < 5 ? lands[i % 4] : '' });
    });
    w.engine_remarks = ['Beaucoup de féculents', 'Peu de légumes'].map((short, position) => ({
      ...{ position, short, text: `${short} sur ce repas.` },
    }));
  });
}

test('Espresso: round arrows ride on the cards, 12 px in, 36 px out, centred, and never cut', async ({
  page,
}) => {
  await fullWeek(page);
  await login(page);
  const next = page.getByRole('button', { name: 'Cartes suivantes' });
  const previous = page.getByRole('button', { name: 'Cartes précédentes' });
  await expect(previous).toBeDisabled();
  for (const width of [1600, 1440, 1280, 820]) {
    await page.setViewportSize({ width, height: 1000 });
    // Read together: the page may still be settling after the change of width.
    const [track, right, left] = await page.evaluate(() =>
      ['[data-testid=carousel]', '[aria-label="Cartes suivantes"]', '[aria-label="Cartes précédentes"]'].map(
        (css) => {
          const r = document.querySelector(css)?.getBoundingClientRect();
          if (!r) throw new Error('not visible');
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        },
      ),
    );
    expect(Math.abs(right.x + 12 - track.x - track.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(left.x + 36 - track.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(right.y + 24 - track.y - track.height / 2)).toBeLessThanOrEqual(1);
    expect(left.x).toBeGreaterThanOrEqual(0);
    const inner = await page.evaluate(() => [
      document.documentElement.clientWidth,
      document.documentElement.scrollWidth,
    ]);
    expect(right.x + 48).toBeLessThanOrEqual(inner[0]);
    expect(inner[1]).toBeLessThanOrEqual(inner[0]);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await next.click();
  await expect(previous).toBeEnabled();
  await expect(page.getByText(/Glisser une carte/)).toHaveCount(0);
});

test('Espresso: the week, day and night', async ({ page }) => {
  await fullWeek(page);
  await login(page);
  await page.getByTestId('carousel').waitFor();
  const color = (css: string, name: 'color' | 'backgroundColor') =>
    page
      .locator(css)
      .first()
      .evaluate((e, n) => getComputedStyle(e)[n], name);
  for (const [theme, bar, card] of [
    ['light', 'rgb(58, 36, 24)', 'rgb(58, 36, 24)'],
    ['dark', 'rgb(20, 13, 9)', 'rgb(42, 27, 19)'],
  ]) {
    await page.evaluate((t) => localStorage.setItem('theme', t), theme);
    await page.reload();
    await page.getByTestId('carousel').waitFor();
    expect(await color('header', 'backgroundColor')).toBe(bar);
    expect(await color('[data-testid=ready-card]', 'backgroundColor')).toBe(card);
    const segments = page.getByTestId('world-segment');
    await expect(segments).toHaveCount(4);
    for (const one of await segments.all())
      await expect(one).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    expect(await color('header nav a[aria-current=page]', 'color')).toBe('rgb(255, 243, 226)');
    if (process.env.SHOTS)
      await page.screenshot({ path: `${process.env.SHOTS}/${theme}.png`, fullPage: true });
  }
});

test('the menu bar: three icons as large as those of the menu, with their tooltips', async ({ page }) => {
  await login(page);
  const bar = page.locator('header').first();
  const size = async (icon: ReturnType<typeof bar.locator>) => (await icon.boundingBox())?.width;
  const menu = await size(bar.locator('nav svg').first());
  for (const [name, text] of [
    ['Rechercher', /^Rechercher\s*Raccourci : (Ctrl\+K|⌘K)/],
    ['Thème : automatique', 'Clic : jour'],
    ['Se déconnecter', 'Se déconnecter'],
  ] as const) {
    const button = bar.getByRole('button', { name, exact: true });
    await expect(button).toHaveText(''); // an icon alone
    expect(await size(button.locator('svg'))).toBe(menu);
    await button.hover();
    await expect(page.getByRole('tooltip')).toContainText(text);
    await page.mouse.move(0, 500);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  }
  for (const next of ['jour', 'nuit', 'automatique']) {
    await bar.getByRole('button', { name: /^Thème/ }).click();
    await expect(bar.getByRole('button', { name: `Thème : ${next}`, exact: true })).toBeVisible();
  }
});

const openOption = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Options de la semaine' }).click();
  await page.getByRole('menuitem', { name }).click();
};

test('R-WEEK-09: the guests of every meal of the week changed in one go, then back to automatic', async ({
  page,
}) => {
  await login(page);
  const counts = () =>
    page
      .getByTestId('week-grid')
      .getByText(/^\d+ pers\.$/)
      .allTextContents();
  await openOption(page, 'Convives de la semaine');
  const box = page.getByTestId('week-guests');
  const before = Number(await box.getByTestId('guests').textContent());
  await box.getByRole('button', { name: 'Un convive de plus' }).click();
  await expect(box.getByTestId('guests')).toHaveText(String(before + 1));
  for (const n of await counts()) expect(n).toBe(`${before + 1} pers.`);
  await page.reload(); // saved
  await openOption(page, 'Convives de la semaine');
  await expect(box.getByTestId('guests')).toHaveText(String(before + 1));
  await box.getByRole('button', { name: "Revenir à l'automatique" }).click();
  await expect(box.getByTestId('guests')).toHaveText(String(before));
  await expect(box.getByRole('button', { name: "Revenir à l'automatique" })).toHaveCount(0);
});

test('R-WEEK-11: « Vider le menu » asks first, then leaves a clean sheet', async ({ page }) => {
  await login(page);
  const grid = page.getByTestId('week-grid');
  // Next week: every meal is to come.
  const title = page.getByRole('heading', { level: 1 });
  const before = (await title.textContent()) ?? '';
  await page.getByRole('button', { name: 'Semaine suivante' }).click();
  await expect(title).not.toHaveText(before);
  await expect(grid).toBeVisible(); // the page has created the week
  const start = await page.evaluate(async () => {
    const day = new URL(location.href).searchParams.get('start')?.replaceAll('"', '');
    const post = async (path: string, body: unknown, method = 'POST') => {
      const r = await fetch(`/api${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
      return r.json();
    };
    const w = await post(`/weeks/by-date/${day}`, {});
    const free = w.slots.find((s: { covered: boolean; fixed: string }) => s.covered && !s.fixed);
    await post(`/weeks/${w.id}/slots/${free.id}`, { off_track: 'Pizzeria inventée' }, 'PATCH');
    return day;
  });
  expect(start).toBeTruthy();
  await page.reload();
  await expect(grid).toContainText('Pizzeria inventée');
  const ask = page.getByRole('dialog', { name: 'Vider le menu ?' });
  await openOption(page, 'Vider le menu');
  await ask.getByRole('button', { name: 'Annuler' }).click();
  await expect(grid).toContainText('Pizzeria inventée');
  await openOption(page, 'Vider le menu');
  await ask.getByRole('button', { name: 'Vider le menu' }).click();
  await expect(grid).not.toContainText('Pizzeria inventée');
  await page.reload(); // saved
  await expect(grid).toBeVisible();
  await expect(grid).not.toContainText('Pizzeria inventée');
  await page.getByRole('button', { name: 'Options de la semaine' }).click();
  await expect(page.getByRole('menuitem', { name: 'Vider le menu' })).toBeDisabled();
});

test('D-37: the A5 menu in black, noon and evening of every day, lines for notes, on one page', async ({
  page,
}) => {
  const long =
    'Filet de cabillaud rôti au citron, écrasé de pommes de terre et fenouil braisé aux olives noires';
  let lastNoon = false;
  let short = true;
  await changeWeek(page, (w) => {
    from22December(w);
    const rest = { recipe_id: null, country: '', minutes: 30, known_plate: false, source: 'known' };
    const more = { reason: '', photo_url: '', component_ids: [], recipe_status: '', status: 'kept' };
    w.proposals = [...Array(14).keys()].map((i) => ({
      ...{ ...rest, ...more, id: 9000 + i, planned_position: i },
      ...(i === 4
        ? { kind: 'plate', label: 'Steak haché + Pâtes + Brocolis' }
        : { kind: 'recipe', label: short ? 'Ravioli' : long }),
    }));
    (w.slots as Record<string, unknown>[]).forEach((s, i) => {
      const covered = i !== 3 && (i !== 13 || lastNoon); // Thursday noon is free
      Object.assign(s, {
        covered,
        fixed: '',
        off_track: '',
        event: '',
        proposal_id: covered ? 9000 + i : null,
      });
    });
  });
  await login(page);
  await page.evaluate(() => localStorage.setItem('theme', 'dark'));
  for ([short, lastNoon] of [
    [true, false],
    [false, false],
    [false, true],
  ]) {
    await page.emulateMedia({ media: 'screen' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.reload();
    await page.getByTestId('week-grid').waitFor();
    await page.setViewportSize({ width: 1123, height: 794 }); // A4, landscape
    await page.emulateMedia({ media: 'print' });
    const menu = page.locator('.print-area');
    const days = menu.getByTestId('print-day');
    // Monday 28 ends the week, unless a meal is planned on the noon of Tuesday 29.
    await expect(days).toHaveCount(lastNoon ? 8 : 7);
    await expect(menu.getByText(/^Du mardi 22 au/)).toHaveText(
      `Du mardi 22 au ${lastNoon ? 'mardi 29' : 'lundi 28'} décembre 2026`,
    );
    await expect(days.nth(0)).toHaveText(`mardi22 déc.Midi\u00a0Soir${short ? 'Ravioli' : long}`); // before the first meal: an empty noon
    await expect(days.nth(2)).toHaveText('jeudi24 déc.Midi\u00a0SoirSteak haché · Pâtes · Brocolis');
    const colours = await menu.evaluate((root) => {
      const all = [...root.querySelectorAll('*')].map((e) => getComputedStyle(e));
      return {
        text: [...new Set(all.map((c) => c.color))].sort(),
        back: [...new Set(all.map((c) => c.backgroundColor + c.backgroundImage))],
      };
    });
    expect(colours.text).toEqual(['rgb(0, 0, 0)', 'rgb(85, 85, 85)']);
    expect(colours.back).toEqual(['rgba(0, 0, 0, 0)none']);
    // A5 on the left half of the sheet, nothing beyond the fold.
    const half = await menu.evaluate((root) =>
      Math.max(...[root, ...root.querySelectorAll('*')].map((e) => e.getBoundingClientRect().right)),
    );
    expect(half).toBeGreaterThan(555);
    expect(half).toBeLessThanOrEqual(562);
    const notes = menu.getByTestId('print-notes').locator('div');
    await expect(notes).toHaveCount(5);
    const pdf = await page.pdf({ preferCSSPageSize: true });
    if (process.env.SHOTS) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(`${process.env.SHOTS}/menu-${short ? 'short' : lastNoon ? 8 : 7}.pdf`, pdf);
      await page.screenshot({ path: `${process.env.SHOTS}/menu-${short ? 'short' : lastNoon ? 8 : 7}.png` });
    }
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
    const [, width, height] = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf.toString('latin1')) ?? [];
    expect([Math.round(Number(width)), Math.round(Number(height))]).toEqual([842, 595]);
  }
});
