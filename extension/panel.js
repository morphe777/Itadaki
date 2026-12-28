// The side panel: settings, the products to buy, the filling and its result.
import { fillInstead, fillOne } from './fill.js';
import { client } from './itadaki.js';
import { inPage } from './page.js';
import { searchUrl, shopOf } from './stores.js';
import { canUpdate, newVersion, update, WrongFolder } from './update.js';

const TRIAL = 3; // products ticked at first
const CHECK = 5000; // ms between two looks at the list of Itadaki
const $ = (id) => document.getElementById(id);
const t = (key, ...values) => chrome.i18n.getMessage(key, values.map(String));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const GOOD = ['ok', 'already'];

let settings = {};
let start = ''; // first day of the week shown
let cart = null;
let stopped = false;
let running = false;
let tabId = null;
let nextPage = 0; // when the next page may be opened: the store is not rushed
let note = ''; // said at the end of a filling
const tabs = new Map(); // store -> its tab: Chrome only tells the address of the tabs of the stores we fill
const ticks = new Set(); // lines of the list
const results = new Map(); // line of the list -> what happened to its product: { kind, text, choices }
const given = new Map(); // barcode -> first line -> packs: two products may be replaced by the same one

class Stopped extends Error {}

// ---------------------------------------------------------------- the tab of the store

async function storeTab() {
  const adapter = shopOf(cart?.store);
  const known = tabs.get(cart?.store?.id);
  if (known !== undefined) {
    try {
      return await chrome.tabs.get(known);
    } catch (e) {
      console.info('tab closed', e);
    }
  }
  const [open] = adapter ? await chrome.tabs.query({ url: `${adapter.origin}/*`, currentWindow: true }) : [];
  const tab = open ?? (await chrome.tabs.create({ url: adapter ? `${adapter.origin}/` : 'about:blank' }));
  tabs.set(cart?.store?.id, tab.id);
  return tab;
}

const visit = async (url) => chrome.tabs.update((await storeTab()).id, { url, active: true });

async function ask(action, ean = '') {
  if (stopped) throw new Stopped();
  const [r] = await chrome.scripting.executeScript({
    target: { tabId },
    func: inPage,
    args: [action, ean, shopOf(cart.store).page],
  });
  return r?.result;
}

async function look(ean) {
  try {
    return (await ask('look', ean)) ?? { state: 'empty' };
  } catch (e) {
    if (e instanceof Stopped) throw e;
    await chrome.tabs.get(tabId); // tab closed: stops here
    console.info('page not ready', e);
    return { state: 'empty' };
  }
}

const shop = {
  sleep,
  look,
  get origin() {
    return shopOf(cart.store).origin;
  },
  search: (words) => searchUrl(cart.store, words),
  async go(url) {
    await sleep(Math.max(0, nextPage - Date.now()));
    if (stopped) throw new Stopped();
    nextPage = Date.now() + 2000 + Math.random() * 1000;
    await chrome.tabs.update(tabId, { url, active: true });
    await sleep(300); // the old page has left
    for (let i = 0; i < 120 && (await chrome.tabs.get(tabId)).status !== 'complete'; i++) await sleep(250);
  },
  click: async (action, ean) => Boolean(await ask(action, ean)),
  list: async () => (await ask('list')) ?? [],
  async match(item, found) {
    const sent = found.map(({ image, page, ...x }) => x);
    try {
      return await client(settings).match(cart, item, sent);
    } catch (e) {
      console.warn('no comparison', e);
      note = [403, 404, 405].includes(e.status) ? 'oldServer' : 'noServer';
      return { auto: null, choices: [] };
    }
  },
  /** What the cart must hold of this product, for all the lines that ended up with it. */
  total(ean, packs) {
    const lines = given.get(ean) ?? new Map();
    given.set(ean, lines.set(this.line, packs));
    return [...lines.values()].reduce((a, b) => a + b, 0);
  },
  line: 0, // the line being filled
};

function pause(why) {
  $('pause').querySelector('p').textContent = t(why, cart.store.name);
  $('pause').hidden = false;
  return new Promise((done, fail) => {
    const end = () => {
      $('pause').hidden = true;
      if (stopped) fail(new Stopped());
      else done();
    };
    $('pause').querySelector('button').onclick = end;
    $('stop').addEventListener('click', end, { once: true });
  });
}

// ---------------------------------------------------------------- the list

const ticked = (item) => item.ids.some((id) => ticks.has(id));
const resultOf = (item) => item.ids.map((id) => results.get(id)).find(Boolean);
const setResult = (item, result) => {
  for (const id of item.ids) result ? results.set(id, result) : results.delete(id);
};
const picked = () => (cart?.ready ?? []).filter(ticked);
const tick = (item, on) => {
  for (const id of item.ids) on ? ticks.add(id) : ticks.delete(id);
};

function pick(test) {
  cart?.ready.forEach((item, i) => {
    tick(item, test(i));
  });
  draw();
}

function say(text, bad = false) {
  $('message').textContent = text;
  $('message').className = bad ? 'bad' : '';
}

const node = (tag, props, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter(Boolean));
  return e;
};

/** The name of a product, that looks for it at the store with the words of the shopping list. */
function link(item, text) {
  const href = searchUrl(cart.store, item.lines[0]);
  if (!href) return node('strong', { textContent: text });
  return node('a', {
    href,
    target: '_blank',
    textContent: text,
    onclick(e) {
      if (running || e.ctrlKey || e.metaKey || e.shiftKey) return; // in a new tab: ours is busy
      e.preventDefault();
      visit(href).catch(console.error);
    },
  });
}

const euros = (price) => price.toLocaleString(t('locale'), { style: 'currency', currency: 'EUR' });

const choiceButton = (item, found) =>
  node(
    'button',
    { type: 'button', className: 'choice', onclick: () => run([{ item, found }]) },
    found.image ? node('img', { src: found.image, alt: '' }) : node('span', {}),
    node('span', { textContent: found.name }),
    node('small', {
      textContent: [
        found.size,
        found.price && euros(found.price),
        `× ${found.packs}`,
        !found.sure && t('unsure'),
        found.bought && t('bought'),
      ]
        .filter(Boolean)
        .join(' · '),
    }),
  );

const readyLine = (item, i) => {
  const result = resultOf(item);
  return node(
    'li',
    {},
    node(
      'label',
      {},
      node('input', {
        type: 'checkbox',
        value: i,
        checked: ticked(item),
        disabled: running,
        onchange(e) {
          tick(item, e.target.checked);
          draw();
        },
      }),
      node('span', { textContent: item.name }),
      node('strong', { textContent: `× ${item.packs}` }),
      node('small', {
        textContent: [item.brand, item.lines.join(', '), !item.sure && t('unsure')]
          .filter(Boolean)
          .join(' · '),
      }),
      result && node('span', { className: `result ${result.kind}`, textContent: result.text }),
    ),
  );
};

const failedLine = (item) => {
  const result = resultOf(item);
  return node(
    'li',
    {},
    link(item, item.name),
    document.createTextNode(` × ${item.packs}`),
    result && node('small', { textContent: result.text }),
    ...(result?.choices ?? []).map((found) => choiceButton(item, found)),
  );
};

function section(id, items, text, line) {
  $(id).hidden = items.length === 0;
  $(id).querySelector('summary').textContent = t(text, items.length);
  $(id)
    .querySelector('ul')
    .replaceChildren(...items.map(line));
}

/** Everything on screen, from the cart, the ticks and the results. */
function draw() {
  const ready = cart?.ready ?? [];
  const fills = Boolean(shopOf(cart?.store));
  const at = document.activeElement?.matches('#lines input') ? document.activeElement.value : null;
  section('ready', fills ? ready : [], 'ready', readyLine);
  section('failed', fills ? ready.filter((x) => resultOf(x)?.kind === 'bad') : ready, 'failed', failedLine);
  section('missing', cart?.missing ?? [], 'missing', (m) => node('li', {}, link(m, m.lines[0])));
  if (at !== null) document.querySelector(`#lines input[value="${at}"]`)?.focus();

  const stores = cart?.stores ?? [];
  $('store').hidden = stores.length < 2;
  $('store').replaceChildren(
    ...stores.map((s) => node('option', { value: s.id, textContent: s.name, selected: s === cart.store })),
  );
  const site = shopOf(cart?.store) ? cart.store.domain : '';
  $('ready-hint').textContent = t('readyHint', site);
  $('report-hint').textContent = t('reportHint', cart?.store?.name ?? '');
  const n = picked().length;
  $('fill').textContent = t('fill', n);
  $('fill').disabled = running || n === 0;
  $('fill').hidden = $('see').hidden = Boolean(cart) && !fills;
  $('stop').hidden = !running;
  for (const b of document.querySelectorAll('#picks button, nav button, #open-settings, #see, #store'))
    b.disabled = running;
}

/** quiet: the list shown stays on screen, with its ticks and its results. */
async function load(quiet = false) {
  if (!running) checkVersion();
  const had = quiet && cart ? picked().length > 0 || cart.ready.length === 0 : null;
  if (!quiet) {
    cart = null;
    ticks.clear();
    results.clear();
    say(t('loading'));
    draw();
  }
  try {
    const api = client(settings);
    start ||= await api.currentWeek();
    const asked = start;
    const read = await api.cart(asked, settings.store);
    if (running || asked !== start) return; // meanwhile, the user moved on
    cart = read;
    given.clear(); // two lines with the same product are now one
    if (!cart) say(t('noWeek'));
    else if (!cart.store) say(t('noStore'));
    else if (!(cart.ready.length + cart.missing.length)) say(t('noList'));
    else if (!shopOf(cart.store)) say(t('linksOnly', cart.store.name));
    else if (!quiet || !results.size) say('');
  } catch (e) {
    console.warn(e);
    cart = null;
    say(e.status === 401 || e.status === 403 ? t('badToken') : t('noServer'), true);
  }
  const day = { day: 'numeric', month: 'long', timeZone: 'UTC' };
  $('week').textContent = start
    ? t('week', new Date(`${start}T12:00:00Z`).toLocaleDateString(t('locale'), day))
    : '';
  // Another list, or nothing left of what was ticked: the first ones again.
  if (had === null || (had && !picked().length)) pick((i) => i < TRIAL);
  else draw();
}

/** R-CART-04: a list made or changed in Itadaki shows by itself. */
async function follow() {
  if (!running && settings.token && start && !$('cart').hidden && document.visibilityState === 'visible') {
    try {
      const now = await client(settings).look(start);
      if (now !== (cart?.seen ?? '')) await load(true);
    } catch (e) {
      console.info('list not read, tried again soon', e);
    }
  }
  setTimeout(follow, CHECK);
}

function move(days) {
  if (!start) return;
  const day = new Date(`${start}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  start = day.toISOString().slice(0, 10);
  load();
}

// ---------------------------------------------------------------- filling

const jobs = []; // { item, found }: found = the product chosen instead
let asked = 0;

/** R-CART-06: what was put in the cart instead is taken again the next weeks. */
async function keep(item, { image, page, amount, amount_unit, packs, sure, ...found }) {
  try {
    await client(settings).keep(cart, item, found);
  } catch (e) {
    console.warn('choice not kept', e);
    note = e.status === 403 ? 'notKept' : 'keepFailed';
  }
}

async function one({ item, found }, report) {
  shop.line = item.ids[0];
  setResult(item, { kind: '', text: t('working') });
  draw();
  const r = found ? await fillInstead(found, shop, pause) : await fillOne(item, shop, pause);
  const good = GOOD.includes(r.result);
  const other = r.instead
    ? ` (${t('instead', [r.instead.name, r.instead.size].filter(Boolean).join(', '))})`
    : '';
  setResult(item, {
    kind: good ? 'good' : 'bad',
    text: t(r.result, r.qty, r.packs) + other,
    choices: r.choices,
  });
  if (!good) {
    const page = r.choices?.length
      ? undefined
      : await ask('outline', found?.ean ?? item.ean).catch((e) => {
          if (e instanceof Stopped) throw e;
          return String(e);
        });
    report.push({ ean: item.ean, name: item.name, ...r, page });
  }
  if (r.instead && r.qty > 0) await keep(item, r.instead);
  return good;
}

/** Fills the cart; what is asked meanwhile waits for its turn. */
async function run(more) {
  for (const job of more) {
    job.before = resultOf(job.item);
    setResult(job.item, { kind: '', text: t('queued') });
  }
  jobs.push(...more);
  asked += more.length;
  if (running) return draw();
  stopped = false;
  running = true;
  note = '';
  $('report').hidden = true;
  const report = [];
  let good = 0;
  let job = null;
  try {
    tabId = (await storeTab()).id;
    for (let n = 1; jobs.length; n++) {
      job = jobs.shift();
      say(t('progress', n, asked));
      if (await one(job, report)) good++;
      job = null;
    }
    say([t('done', good, asked), note && t(note)].filter(Boolean).join(' '));
  } catch (e) {
    if (!(e instanceof Stopped)) console.error(e);
    say(e instanceof Stopped ? t('stopped') : t('broken'), !(e instanceof Stopped));
    for (const left of [job, ...jobs.splice(0)]) if (left) setResult(left.item, left.before);
  }
  running = false;
  asked = 0;
  if (report.length) {
    $('report').hidden = false;
    $('report').querySelector('textarea').value = JSON.stringify(report, null, 1);
  }
  draw();
  if (report.length) {
    $('ready').open = false; // what is left to do comes first
    $('failed').open = true;
  }
}

// ---------------------------------------------------------------- a new version (R-EXT-02, R-EXT-03)

/** R-EXT-03: some browsers (Brave) let no page write in a folder: what to do is then said step by step. */
const byHand = (yes) => {
  $('by-itself').hidden = yes;
  $('by-hand').hidden = !yes;
};

async function checkVersion() {
  const version = settings.server ? await newVersion(settings.server) : '';
  $('update').hidden = !version;
  $('update').querySelector('p').textContent = t('newVersion', version);
  $('update').querySelector('a').href = `${settings.server}/administration#extension`;
  byHand(!canUpdate());
}

$('show-by-hand').onclick = () => byHand(true);
$('restart').onclick = () => !running && chrome.runtime.reload();

$('do-update').onclick = async (e) => {
  if (running) return;
  const said = $('update').querySelector('p');
  e.target.disabled = true;
  try {
    await update(settings.server);
    said.textContent = t('updated');
    await sleep(1500); // the time to read it: the restart closes this panel
    chrome.runtime.reload();
  } catch (error) {
    if (error.name === 'AbortError') return; // no folder chosen
    console.warn('no update', error);
    const wrong = error instanceof WrongFolder;
    said.textContent = t(wrong ? 'wrongFolder' : 'updateFailed');
    byHand(!wrong);
  } finally {
    e.target.disabled = false;
  }
};

// ---------------------------------------------------------------- settings

function show(which) {
  $('settings').hidden = which !== 'settings';
  $('cart').hidden = which !== 'cart';
}

$('settings').addEventListener('submit', async (e) => {
  e.preventDefault();
  const server = new URL($('server').value).origin;
  // Asked by the browser, for this address only.
  if (!(await chrome.permissions.request({ origins: [`${server}/*`] }))) return;
  settings = { ...settings, server, token: $('token').value.trim() };
  await chrome.storage.local.set(settings);
  start = '';
  show('cart');
  load();
});
$('open-settings').onclick = () => {
  $('server').value = settings.server ?? '';
  $('token').value = settings.token ?? '';
  show($('settings').hidden ? 'settings' : settings.token ? 'cart' : 'settings');
};
$('before').onclick = () => move(-7);
$('after').onclick = () => move(7);
$('reload').onclick = () => load(true);
$('first').onclick = () => pick((i) => i < TRIAL);
$('all').onclick = () => pick(() => true);
$('none').onclick = () => pick(() => false);
$('fill').onclick = () => run(picked().map((item) => ({ item })));
$('store').onchange = async (e) => {
  settings.store = e.target.value;
  await chrome.storage.local.set({ store: settings.store });
  load();
};
$('stop').addEventListener('click', () => {
  stopped = true;
});
$('see').onclick = () => visit(shop.origin + shopOf(cart.store).cart);
$('copy').onclick = async () => {
  await navigator.clipboard.writeText($('report').querySelector('textarea').value);
  $('copy').textContent = t('copied');
};

$('version').textContent = chrome.runtime.getManifest().version;
document.documentElement.lang = t('locale');
for (const e of document.querySelectorAll('[data-t]')) e.textContent = t(e.dataset.t);
for (const e of document.querySelectorAll('[data-label]')) e.ariaLabel = t(e.dataset.label);
settings = await chrome.storage.local.get(['server', 'token', 'store']);
if (settings.token) {
  show('cart');
  load();
} else show('settings');
setTimeout(follow, CHECK);
