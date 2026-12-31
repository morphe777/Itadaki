import { type APIRequestContext, type BrowserContext, expect, type Page, test } from '@playwright/test';
import type { CurrentWeek, Idea, Recipe, ShoppingList, Week } from '../src/lib/api';
import { login } from './helpers';

const PHONE = { viewport: { width: 393, height: 852 }, screen: { width: 393, height: 852 } };
const TABLET = { viewport: { width: 1180, height: 820 }, screen: { width: 1180, height: 820 } };
const TOUCH = { hasTouch: true, isMobile: true };

const get = async <T>(r: APIRequestContext, path: string): Promise<T> => (await r.get(`/api${path}`)).json();

/** The dinner of today and the one of the next day of the same week are cooked at home; tonight has its dish. Whatever
 * the day the tests run: the dinner of today is never over. */
async function tonight(page: Page, dish: string) {
  const r = page.request;
  const current = await get<CurrentWeek>(r, '/weeks/current');
  let week = (await (await r.post(`/api/weeks/by-date/${current.going_on}`)).json()) as Week;
  const slot = week.slots.find((s) => s.day === current.today && s.meal === 'dinner');
  if (!slot) throw new Error('no dinner today');
  const recipe = (await get<Recipe[]>(r, '/recipes')).find((x) => x.name === dish);
  await r.patch(`/api/weeks/${week.id}/slots/${slot.id}`, {
    data: { covered: true, off_track: '', guests: 2 },
  });
  if (!week.proposals.some((p) => p.recipe_id === recipe?.id && p.status !== 'rejected'))
    week = await (
      await r.post(`/api/weeks/${week.id}/proposals`, { data: { recipe_id: recipe?.id } })
    ).json();
  const p = week.proposals.find((x) => x.recipe_id === recipe?.id && x.status !== 'rejected');
  const placed = await r.patch(`/api/weeks/${week.id}/slots/${slot.id}`, { data: { proposal_id: p?.id } });
  expect(placed.ok()).toBe(true);
  return { week: week.id, slot: slot.id, current };
}

/** Nothing is wider than the screen, and what is touched is large enough. */
async function fits(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  const small = await page
    .locator('main button:visible, nav a:visible, nav button:visible')
    .evaluateAll((all) =>
      all
        .map((e) => ({ name: e.getAttribute('aria-label') ?? e.textContent, box: e.getBoundingClientRect() }))
        .filter(({ box }) => box.height < 43.5 || box.width < 43.5)
        .map(({ name, box }) => `${name} ${Math.round(box.width)}×${Math.round(box.height)}`),
    );
  expect(small).toEqual([]);
}

/** A line of the list by its own name: the dish it is for is written on it too. */
const line = (page: Page, name: string) =>
  page.getByTestId('store-line').filter({ has: page.getByRole('checkbox', { name, exact: true }) });

/** Its own name at each repeat: the server keeps what the one before added. */
const fresh = (name: string) => `${name}${test.info().repeatEachIndex || ''}`;

const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS) return;
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(400); // the windows and the messages come in smoothly
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

test.describe('on a phone', () => {
  test.use({ ...PHONE, ...TOUCH });

  test('R-VIEW-01: a phone starts on « Itinérant », the choice is kept, an address always opens', async ({
    page,
  }) => {
    await login(page);
    const bar = page.getByRole('navigation', { name: 'Menu' });
    await expect(bar.getByRole('link')).toHaveText(['Semaine', 'Courses', 'Recettes', /^Noter/]);
    const more = page.getByRole('button', { name: 'Affichage, recherche, réglages' });
    await more.click();
    await shot(page, 'phone-display');
    await expect(page.getByRole('button', { name: /^Itinérant/ })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: /^Cuisine/ }).click();
    await expect(bar.getByRole('link')).toHaveText([
      "Aujourd'hui",
      'Semaine',
      'Courses',
      'Recettes',
      /^Noter/,
    ]);
    await page.reload();
    await expect(bar.getByRole('link').first()).toHaveText("Aujourd'hui");
    await more.click();
    await page.getByRole('button', { name: /^Complet/ }).click();
    await expect(page.getByRole('link', { name: 'Administration' })).toBeVisible();
    // Back from the footer: the menu bar has no room for it on a phone.
    await page.getByTestId('footer').getByRole('button', { name: 'Affichage de cet appareil' }).click();
    await page.getByRole('button', { name: /^Itinérant/ }).click();
    await expect(bar).toBeVisible();
    for (const path of ['/administration', '/produits', '/analyse', '/recettes?tab=components']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(bar).toBeVisible();
    }
  });

  test('R-WEEK-12: the meal of tonight comes first; guests, another dish, something else', async ({
    page,
  }) => {
    await login(page);
    const { week, slot } = await tonight(page, 'Gratin test');
    const now = async () =>
      (
        await get<Week>(
          page.request,
          `/weeks/by-date/${(await get<CurrentWeek>(page.request, '/weeks/current')).going_on}`,
        )
      ).slots.find((s) => s.id === slot);
    await page.reload();
    const first = page.getByTestId('next-meal');
    await expect(first.getByRole('heading')).toHaveText('Gratin test');
    await expect(first).toContainText('Ce soir');
    await fits(page);
    await shot(page, 'phone-week');
    await first.getByRole('button', { name: 'Changer' }).click();
    const sheet = page.getByRole('dialog');
    await shot(page, 'phone-meal');
    await sheet.getByRole('button', { name: 'Un convive de plus' }).click();
    await expect(sheet.getByTestId('guests')).toHaveText('3');
    expect((await now())?.guests).toBe(3);
    // Another dish, without AI, at the same meal.
    await sheet.getByRole('button', { name: /^Un autre plat/ }).click();
    await expect(sheet).toBeHidden();
    await expect(first.getByRole('heading')).not.toHaveText('Gratin test');
    const dish = await first.getByRole('heading').textContent();
    // They eat out; then in the end they do not.
    await first.getByRole('button', { name: 'Changer' }).click();
    await sheet.getByRole('button', { name: /^On mange autre chose/ }).click();
    await sheet.getByRole('button', { name: 'Restaurant' }).click();
    await expect(first.getByRole('heading')).toHaveText('Restaurant');
    expect((await now())?.off_track).toBe('Restaurant');
    await page.getByRole('button', { name: 'Annuler' }).click();
    await expect(first.getByRole('heading')).toHaveText(dish ?? '');
    // The recipe, and back to the week.
    await first.getByRole('link', { name: 'Cuisiner' }).click();
    await expect(page).toHaveURL(new RegExp(`/cuisine\\?week=${week}&slot=${slot}`));
    await fits(page);
    await shot(page, 'phone-cook');
    await page.getByRole('button', { name: 'Quitter le mode cuisine' }).click();
    await expect(first).toBeVisible();
  });

  test('R-PROP-06: the next week is sorted from the phone', async ({ page }) => {
    await login(page);
    await page.getByRole('tab', { name: /^Prochaine/ }).click();
    await expect(page.getByRole('tab', { name: /^Prochaine/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'En cours' })).toHaveAttribute('aria-selected', 'false');
    const { start_date } = await get<CurrentWeek>(page.request, '/weeks/current');
    const w = (await (await page.request.post(`/api/weeks/by-date/${start_date}`)).json()) as Week;
    const free = w.slots.find((s) => s.meal === 'dinner');
    const url = `/api/weeks/${w.id}`;
    await page.request.patch(`${url}/slots/${free?.id}`, { data: { covered: true, guests: 2 } });
    // A dish put on a meal, then replaced without AI: what comes instead waits for a choice.
    const recipe = (await get<Recipe[]>(page.request, '/recipes')).find((r) => r.name === 'Gratin test');
    const added = await page.request.post(`${url}/proposals`, { data: { recipe_id: recipe?.id } });
    const p = ((await added.json()) as Week).proposals.find((x) => x.recipe_id === recipe?.id);
    await page.request.patch(`${url}/slots/${free?.id}`, { data: { proposal_id: p?.id } });
    const other = await page.request.post(`${url}/proposals/${p?.id}/other`);
    expect(other.ok()).toBe(true);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Semaine');
    await expect(page.getByRole('tab', { name: 'Prochaine · 1 à trier' })).toBeVisible();
    await fits(page);
    await shot(page, 'phone-next');
    await page.getByTestId('sort-open').click();
    await shot(page, 'phone-sort');
    await page.getByRole('dialog').getByRole('button', { name: 'Sélectionner' }).click();
    await expect(page.getByText('Tout est trié')).toBeVisible();
    await page.getByRole('button', { name: 'Faire la liste de courses' }).click();
    await expect(page).toHaveURL(new RegExp(`/courses\\?start=${start_date}`));
    await expect(page.getByTestId('store-line').first()).toBeVisible();
  });

  test('R-SHOP-08, R-SHOP-09: the list in the shop, and the order received', async ({ page }) => {
    await login(page);
    const { week } = await tonight(page, 'Poulet curry test');
    await page.request.post(`/api/weeks/${week}/shopping`);
    const lines = async () => (await get<ShoppingList>(page.request, `/weeks/${week}/shopping`)).items;
    const bought = async () =>
      (await lines())
        .filter((i) => i.bought)
        .map((i) => i.name)
        .sort();
    await page.goto('/courses');
    const poulet = page.getByRole('checkbox', { name: 'Poulet', exact: true });
    await expect(poulet).toBeVisible();
    await fits(page);
    await shot(page, 'phone-store');
    const n = await page.getByRole('checkbox').count();
    await line(page, 'Poulet').click();
    await expect(poulet).toBeHidden();
    await expect(page.getByRole('tab', { name: `Reste · ${n - 1}` })).toBeVisible();
    await expect.poll(bought).toEqual(['Poulet']);
    // Something added in the shop.
    await page.getByLabel('Ajouter un produit').fill('Piles');
    await page.getByRole('button', { name: 'Ajouter', exact: true }).first().click();
    await expect(page.getByRole('checkbox', { name: 'Piles' })).toBeEnabled();
    await page.getByRole('button', { name: 'Commande reçue : tout cocher' }).click();
    await expect(page.getByRole('tab', { name: 'Reste · 0' })).toBeVisible();
    await shot(page, 'phone-received');
    await expect.poll(async () => (await bought()).length).toBe((await lines()).length);
    // Missing in the order: the only thing left to buy.
    await line(page, 'Piles').click();
    await page.getByRole('tab', { name: 'Reste · 1' }).click();
    await expect(page.getByTestId('store-line')).toHaveCount(1);
    await expect
      .poll(async () => (await lines()).filter((i) => !i.bought).map((i) => i.name))
      .toEqual(['Piles']);
  });

  test('R-IDEA-01, R-IMPORT-03, R-SHOP-10: what is added from the phone', async ({ page }) => {
    const [read, blurred] = [fresh('Page 12'), fresh('Page floue')];
    await login(page);
    const plus = page.getByRole('navigation').getByRole('button', { name: 'Ajouter' });
    const sheet = page.getByRole('dialog');
    const ideas = () => get<Idea[]>(page.request, '/ideas');
    // A picture made here, like the camera would.
    const photo = async (name: string) => ({
      name,
      mimeType: 'image/png',
      buffer: Buffer.from(
        await page.evaluate(() => {
          const c = document.createElement('canvas');
          c.width = c.height = 60;
          return c.toDataURL('image/png').split(',')[1];
        }),
        'base64',
      ),
    });
    await plus.click();
    await shot(page, 'phone-add');
    await sheet.getByRole('button', { name: /^Une idée de plat/ }).click();
    await sheet.getByLabel('Nom du plat').fill('Tarte du marché');
    await sheet.getByTestId('idea-photo').setInputFiles(await photo('tarte.png'));
    await expect(sheet.getByRole('button', { name: 'Retirer la photo' })).toBeVisible();
    await shot(page, 'phone-idea');
    await sheet.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(sheet).toBeHidden();
    await expect
      .poll(async () => !!(await ideas()).find((i) => i.name === 'Tarte du marché')?.photo_url)
      .toBe(true);
    // The page of a book: read by the AI, a recipe to discover.
    await plus.click();
    await sheet.getByTestId('recipe-photo').setInputFiles(await photo('livre.png'));
    await sheet.getByLabel('Nom (facultatif)').fill(read);
    await sheet.getByRole('button', { name: 'Lire la recette' }).click();
    await expect(page.getByText(`Recette ajoutée : ${read} (lue)`)).toBeVisible();
    // Not readable: said, and the photo is still there.
    await plus.click();
    await sheet.getByTestId('recipe-photo').setInputFiles(await photo('floue.png'));
    await sheet.getByLabel('Nom (facultatif)').fill(blurred);
    await sheet.getByRole('button', { name: 'Lire la recette' }).click();
    await expect(page.getByText('Aucune recette lisible sur cette photo.')).toBeVisible();
    await page.goto('/recettes?tab=ideas');
    await expect(page.getByRole('listitem', { name: blurred, exact: true }).locator('img')).toBeVisible();
    await fits(page);
    await shot(page, 'phone-ideas');
    // Two products in a row, for the next order.
    await plus.click();
    await sheet.getByRole('button', { name: /^Un produit à acheter/ }).click();
    for (const name of ['Ampoules', 'Savon noir']) {
      await sheet.getByLabel('Produit').fill(name);
      await sheet.getByRole('button', { name: 'Ajouter', exact: true }).click();
    }
    await expect(sheet.getByRole('status')).toHaveText('Ajouté : Savon noir, Ampoules');
    const { start_date } = await get<CurrentWeek>(page.request, '/weeks/current');
    await expect
      .poll(async () => {
        const w = await get<Week | null>(page.request, `/weeks/by-date/${start_date}`);
        if (!w) return [];
        const l = await get<ShoppingList>(page.request, `/weeks/${w.id}/shopping`);
        return l.items.map((i) => i.name).filter((x) => ['Ampoules', 'Savon noir'].includes(x));
      })
      .toHaveLength(2);
  });

  test('the recipes are read, and put in the week', async ({ page }) => {
    await login(page);
    await page.getByRole('link', { name: 'Recettes' }).click();
    await page.getByLabel('Rechercher (nom, tag, ingrédient)').fill('omelette');
    await expect(page.getByTestId('read-card')).toHaveCount(1);
    await fits(page);
    await page.getByTestId('read-card').getByRole('link').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Omelette test');
    await fits(page);
    await expect(page.getByRole('button', { name: /semaine/i })).toBeVisible();
    await page.getByRole('button', { name: 'Quitter le mode cuisine' }).click();
    await expect(page.getByTestId('read-card').first()).toBeVisible();
    await shot(page, 'phone-recipes');
    await page.getByRole('link', { name: /^Noter/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await fits(page);
    await shot(page, 'phone-rate');
  });

  test.describe(() => {
    test.use({ serviceWorkers: 'allow' });

    test('R-OFF-01: in a shop without network, the list opens, and what is done goes when it is back', async ({
      page,
      context,
    }) => {
      const candles = fresh('Bougies');
      await login(page);
      const { week } = await tonight(page, 'Poulet curry test');
      await page.request.post(`/api/weeks/${week}/shopping`);
      const { items } = await get<ShoppingList>(page.request, `/weeks/${week}/shopping`);
      await page.request.put(`/api/weeks/${week}/shopping/bought`, { data: { items: [], received: false } });
      expect(items.length).toBeGreaterThan(1);
      await page.goto('/courses');
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await page.reload(); // everything goes through the service worker
      await expect(page.getByRole('checkbox', { name: 'Poulet', exact: true })).toBeVisible();
      await page.waitForLoadState('networkidle');

      await cut(context, true);
      await page.reload();
      await expect(page.getByRole('checkbox', { name: 'Poulet', exact: true })).toBeVisible();
      await expect(page.getByText('Pas de réseau : voici la dernière lecture.')).toBeVisible();
      await line(page, 'Poulet').click();
      await page.getByLabel('Ajouter un produit').fill(candles);
      await page.getByRole('button', { name: 'Ajouter', exact: true }).first().click();
      await expect(line(page, candles)).toContainText('à envoyer');
      await expect(page.getByText('Pas de réseau : 2 à envoyer dès son retour.')).toBeVisible();
      await shot(page, 'phone-offline');
      await page.reload(); // the app closed and opened again, still without network
      await expect(line(page, candles)).toBeVisible();
      await expect(page.getByRole('checkbox', { name: 'Poulet', exact: true })).toBeHidden();
      // The menu is there too.
      await page.getByRole('link', { name: 'Semaine' }).click();
      await expect(page.getByTestId('next-meal')).toBeVisible();

      await cut(context, false);
      await expect
        .poll(
          async () => {
            const l = await get<ShoppingList>(page.request, `/weeks/${week}/shopping`);
            return l.items
              .filter((i) => i.name === 'Poulet' || i.name === candles)
              .map((i) => `${i.name} ${i.bought}`)
              .sort();
          },
          { timeout: 25_000 },
        )
        .toEqual([`${candles} false`, 'Poulet true']);
      await expect(page.getByText('Pas de réseau', { exact: false })).toBeHidden();
      // Logging out leaves nothing of the family on the device.
      await page.getByRole('button', { name: 'Affichage, recherche, réglages' }).click();
      await page.getByRole('button', { name: /^Se déconnecter/ }).click();
      await expect(page.getByLabel('Mot de passe', { exact: true })).toBeVisible();
      expect(
        await page.evaluate(async () => {
          const c = await caches.open('itadaki-data');
          return (await c.keys())
            .map((k) => new URL(k.url).pathname)
            .filter(
              // Said to anyone: nothing of the family.
              (p) => !['/api/auth/state', '/api/meta'].includes(p),
            );
        }),
      ).toEqual([]);
    });
  });
});

/** Without network, for the page and for its service worker. */
const cut = (context: BrowserContext, off: boolean) => context.setOffline(off);

test.describe('on a tablet', () => {
  test.use({ ...TABLET, ...TOUCH });

  test('R-VIEW-01: a tablet starts on « Cuisine »: the dish of the day, in large', async ({ page }) => {
    await login(page);
    const { week, slot, current } = await tonight(page, 'Gratin test');
    await page.reload();
    const today = page.getByTestId('today');
    // At noon the lunch of today comes first when it has a dish: the seed has none.
    await expect(today.getByRole('heading', { level: 1 })).toHaveText('Gratin test');
    await expect(today).toContainText('Ce soir');
    await fits(page);
    await shot(page, 'tablet-today');
    await today.getByRole('button', { name: 'Un convive de plus' }).click();
    await expect(today.getByTestId('today-guests')).toHaveText('3');
    await expect(page.getByRole('heading', { name: 'Ingrédients pour 3' })).toBeVisible();
    // None left: on the next order.
    await page.getByRole('button', { name: "Il n'y a plus de : Crème" }).click();
    await expect(page.getByText('Sur la liste')).toBeVisible();
    await expect
      .poll(async () => {
        const w = await get<Week | null>(page.request, `/weeks/by-date/${current.start_date}`);
        if (!w) return [];
        return (await get<ShoppingList>(page.request, `/weeks/${w.id}/shopping`)).items.map((i) => i.name);
      })
      .toContain('Crème');
    await today.getByRole('link', { name: 'Commencer' }).click();
    // R-COOK-02: the number chosen follows, the menu keeps its own; one touch goes back to it.
    await expect(page).toHaveURL(new RegExp(`/cuisine\\?week=${week}&slot=${slot}&guests=3`));
    await expect(page.getByTestId('cook-guests')).toHaveText('3');
    const kept = await get<Week>(page.request, `/weeks/by-date/${current.going_on}`);
    expect(kept.slots.find((s) => s.id === slot)?.guests).toBe(2);
    await page.getByRole('button', { name: 'Revenir au nombre du menu' }).click();
    await expect(page.getByTestId('cook-guests')).toHaveText('2');
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await fits(page);
    await shot(page, 'tablet-cook');
    await page.getByRole('button', { name: 'Quitter le mode cuisine' }).click();
    await page.getByRole('link', { name: 'Semaine' }).click();
    await expect(page.locator('tr[aria-current="date"]')).toContainText('Gratin test');
    await fits(page);
    await shot(page, 'tablet-week');
    await page.getByRole('link', { name: 'Recettes' }).click();
    await expect(page.getByTestId('read-card').first()).toBeVisible();
    await fits(page);
    await shot(page, 'tablet-recipes');
    // The same, upright.
    await page.setViewportSize({ width: 820, height: 1180 });
    for (const [path, name] of [
      ['/', 'today'],
      ['/cuisine', 'week'],
      ['/recettes', 'recipes'],
      ['/noter', 'rate'],
    ]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await fits(page);
      await shot(page, `upright-${name}`);
    }
  });

  test('R-VIEW-02: on a tablet, the menu is changed from its table: another dish, a swap, guests, a wish for the AI', async ({
    page,
  }) => {
    await login(page);
    const { week, slot, current } = await tonight(page, 'Gratin test');
    const at = async () =>
      (await get<Week>(page.request, `/weeks/by-date/${current.going_on}`)).slots.find((s) => s.id === slot);
    await page.goto('/cuisine');
    const today = page.locator('tr[aria-current="date"]');
    const cell = today.getByRole('button', { name: / soir : / });
    await expect(cell).toContainText('Gratin test');
    await cell.click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('link', { name: /^Voir la recette/ })).toBeVisible();
    await sheet.getByRole('button', { name: 'Un convive de plus' }).click();
    await expect(sheet.getByTestId('guests')).toHaveText('3');
    await shot(page, 'cuisine-repas');
    await sheet.getByRole('button', { name: /^On mange autre chose/ }).click();
    await sheet.getByRole('button', { name: 'Chez des amis' }).click();
    await expect(sheet).toBeHidden();
    await expect(cell).toContainText('Chez des amis');
    await cell.click();
    await sheet.getByRole('button', { name: /^Finalement/ }).click();
    // A free meal: a recipe is chosen.
    await expect(cell).toContainText('Rien de choisi');
    await cell.click();
    await sheet.getByRole('button', { name: /^Choisir un plat/ }).click();
    await sheet.getByRole('searchbox').fill('Omelette');
    await sheet.getByRole('button', { name: /^Omelette test/ }).click();
    await expect(cell).toContainText('Omelette test');
    // The AI, with a wish: for this meal alone, and nothing is decided without a yes.
    await cell.click();
    await sheet.getByRole('button', { name: /^Demander à l'IA/ }).click();
    await expect(sheet).toContainText('appel payant');
    await sheet.getByRole('button', { name: 'plus léger' }).click();
    await shot(page, 'cuisine-envie');
    const asked = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/engine'));
    await sheet.getByRole('button', { name: 'Proposer' }).click();
    expect((await asked).postDataJSON()).toEqual({ slot_id: slot, instruction: 'plus léger' });
    await expect(sheet).toBeHidden();
    await expect(cell).toContainText('proposé, à garder ou non', { timeout: 20_000 });
    await expect(page.getByText('le plat proposé attend dans le menu', { exact: false })).toBeVisible();
    await shot(page, 'cuisine-propose');
    expect((await at())?.proposal_id).toBeNull();
    await cell.click();
    await sheet.getByRole('button', { name: /^Garder ce plat/ }).click();
    await expect(cell).not.toContainText('proposé, à garder ou non');
    expect((await at())?.proposal_id).not.toBeNull();
    await fits(page);
    // The next week is changed the same way.
    await page.getByRole('tab', { name: 'Prochaine' }).click();
    await page
      .getByRole('button', { name: / soir : / })
      .first()
      .click();
    await expect(
      sheet.getByRole('button', { name: /^Demander à l'IA|^On mange autre chose/ }).first(),
    ).toBeVisible();
    expect(week).toBeGreaterThan(0);
  });

  test('R-SHOP-11: on a tablet, the list is made ready in front of the cupboards', async ({ page }) => {
    await login(page);
    const r = page.request;
    const current = await get<CurrentWeek>(r, '/weeks/current');
    const day = new Date(`${current.going_on}T12:00:00Z`);
    if (current.start_date === current.going_on) day.setUTCDate(day.getUTCDate() + 7);
    const start =
      current.start_date === current.going_on ? day.toISOString().slice(0, 10) : current.start_date;
    let w = (await (await r.post(`/api/weeks/by-date/${start}`)).json()) as Week;
    const recipe = (await get<Recipe[]>(r, '/recipes')).find((x) => x.name === 'Gratin test');
    if (!w.proposals.some((p) => p.recipe_id === recipe?.id && p.status === 'kept')) {
      w = await (await r.post(`/api/weeks/${w.id}/proposals`, { data: { recipe_id: recipe?.id } })).json();
      const meal = w.slots.find((s) => s.covered && !s.fixed && !s.proposal_id);
      const placed = await r.patch(`/api/weeks/${w.id}/slots/${meal?.id}`, {
        data: { proposal_id: w.proposals.at(-1)?.id },
      });
      expect(placed.ok()).toBe(true);
    }
    const lines = async () => (await get<ShoppingList>(r, `/weeks/${w.id}/shopping`)).items;
    await page.goto('/');
    await page.getByRole('navigation').getByRole('link', { name: 'Courses' }).click();
    await expect(page.getByRole('tab', { name: 'Prochaine' })).toHaveAttribute('aria-selected', 'true');
    await page
      .getByRole('button', { name: /^(Générer|Mettre à jour) la liste$/ })
      .first()
      .click();
    await expect(page.getByText(/^Liste à jour/)).toBeVisible();
    const row = page.getByTestId('prepare-line').filter({ hasText: 'Crème' });
    await expect(row).toBeVisible();
    const order = () => page.getByTestId('prepare-line').evaluateAll((all) => all.map((e) => e.ariaLabel));
    const before = await order();
    // Some is left: not bought, and the line stays where it is. It is not « bought ».
    await row.getByRole('button', { name: /^(J'en ai|Oui)$/ }).click();
    await expect(row).toContainText('Encore à la maison');
    expect(await order()).toEqual(before);
    expect((await lines()).find((i) => i.name === 'Crème')?.bought).toBe(false);
    await expect(page.getByTestId('list-count')).toContainText('1 à la maison');
    await shot(page, 'cuisine-courses');
    await row.getByRole('button', { name: 'En acheter' }).click();
    await expect(row.getByRole('button', { name: "J'en ai" })).toBeVisible();
    // How much, then something more, then one line less.
    await row.getByLabel('Quantité : Crème').fill('2,5');
    await row.getByLabel('Quantité : Crème').press('Enter');
    await expect.poll(async () => (await lines()).find((i) => i.name === 'Crème')?.quantity).toBe(2.5);
    const field = page.getByRole('combobox', { name: 'Ajouter un produit' });
    await field.fill('Bougies de cuisine');
    await field.press('Enter');
    const candles = page.getByTestId('prepare-line').filter({ hasText: 'Bougies de cuisine' });
    await expect(candles).toBeVisible();
    await expect(candles.getByRole('button', { name: "J'en ai" })).toHaveCount(0); // added by hand: it is wanted
    await candles.getByRole('button', { name: 'Supprimer : Bougies de cuisine' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
    await expect(candles).toHaveCount(0);
    await fits(page);
    await page.setViewportSize({ width: 820, height: 1180 });
    await fits(page);
    await shot(page, 'cuisine-courses-debout');
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
    });
    await shot(page, 'cuisine-courses-nuit');
  });
});

test('R-WEEK-12: on a computer, « Cuisine » shows the week being eaten, not the one to plan', async ({
  page,
}) => {
  await login(page);
  await tonight(page, 'Omelette test');
  await page.goto('/cuisine');
  await expect(page.getByText('Omelette test').first()).toBeVisible();
});
