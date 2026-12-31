// The side panel: the products to buy in three steps, the invoices, the settings.
import { bare } from './check.js';
import { button, date, euros, icon, node, redraw, round, t, tn } from './dom.js';
import { fillInstead, fillOne } from './fill.js';
import { client } from './itadaki.js';
import { forget, hush, incidents, note, say } from './message.js';
import { inPage } from './page.js';
import { adopt, byAisle, DONE, estimate, GAPS, judge, numberIn, placeOf, resultOf, sort } from './steps.js';
import { searchUrl, shopOf } from './stores.js';
import { canUpdate, newVersion, save as saveFile, update as updateHere, WrongFolder } from './update.js';

const CHECK = 5000; // ms between two looks at the list of Itadaki
const HAND = 1000; // ms between two looks at what is put in the cart by hand
const ORDERS = 10; // orders looked at in one go
const INVOICES = 20; // invoices fetched in one go
const STEPS = ['add', 'settle', 'cart'];
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

let settings = {};
let page = 'cart'; // cart | invoices | settings
let start = ''; // first day of the week shown
let cart = null;
let info = ''; // why there is no list
let job = ''; // fill | check | invoices, one at a time: there is one tab of the store
let going = null; // what the filling is at: { name, n, of }
let asking = null; // a question of the store, that waits for the user: { why, end }
let stopped = false;
let tabId = null;
let nextPage = 0; // when the next page may be opened: the store is not rushed
let remark = ''; // said at the end of a filling
let hunt = null; // R-CART-10: the line looked for by hand
let last = null; // the last time the invoices were fetched
let link = null; // what Itadaki says of the token: { state, access }
let kept = []; // the last incidents
const news = { version: '', got: false, byHand: false }; // R-EXT-04: a version after ours
const busy = new Map(); // line -> queued | working
const tabs = new Map(); // store -> its tab: Chrome only tells the address of the tabs of the stores we fill
const given = new Map(); // barcode -> first line -> packs: two products may be replaced by the same one

/** Of this week and this store, kept until Chrome is closed. */
const FRESH = () => ({
  results: {},
  aside: [],
  off: [],
  extra: [],
  checked: false,
  tried: false,
  step: 'add',
});
let state = FRESH();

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
      remark = [403, 404, 405].includes(e.status) ? 'oldServer' : 'noServer';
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

/** A question of the store: the user answers it in the page, then goes on. */
function pause(why) {
  return new Promise((done, fail) => {
    const end = () => {
      asking = null;
      if (stopped) fail(new Stopped());
      else done();
      draw();
    };
    asking = { why, end };
    draw();
  });
}
function stop() {
  stopped = true;
  asking?.end();
}

// ---------------------------------------------------------------- what is kept

const keyOf = () => `cart:${start}|${cart?.store?.id ?? ''}`;
const keepState = () =>
  chrome.storage.session.set({ [keyOf()]: state }).catch((e) => console.warn('not kept', e));

function setResult(item, result) {
  for (const id of item.ids) {
    if (result) state.results[id] = result;
    else delete state.results[id];
  }
  state.checked = false;
  keepState();
}
const setBusy = (item, what) => {
  for (const id of item.ids) what ? busy.set(id, what) : busy.delete(id);
};
const busyWith = (item) => item.ids.map((id) => busy.get(id)).find(Boolean) ?? '';
const isTicked = (item) => !item.ids.every((id) => state.off.includes(id));
const places = () => (cart ? sort(cart, state) : { add: [], settle: [], cart: [], aside: [] });
const fills = () => Boolean(shopOf(cart?.store));
const picked = () => (fills() ? places().add.filter(isTicked) : []);

function tick(items, on) {
  const ids = items.flatMap((x) => x.ids);
  state.off = on ? state.off.filter((id) => !ids.includes(id)) : [...new Set([...state.off, ...ids])];
  keepState();
  draw();
}
/** For this week and this browser only: nothing changes in Itadaki. */
function leaveAside(item) {
  if (hunt && hunt.ids[0] === item.ids[0]) hunt = null;
  state.aside = [...new Set([...state.aside, ...item.ids])];
  state.checked = false;
  keepState();
  draw();
}

// ---------------------------------------------------------------- drawing

const isHunted = (item) => hunt?.ids[0] === item.ids[0];
const lower = (text) => text.toLocaleLowerCase(t('locale'));
/** « Lait de coco », « , 40 cl » */
const needOf = (item) => {
  const [{ name, quantity, unit }] = item.needs;
  const much = quantity ? `, ${quantity.toLocaleString(t('locale'))}${unit ? ` ${unit}` : ''}` : '';
  return [node('b', { textContent: name }), much && node('span', { className: 'much', textContent: much })];
};
const words = (item) => [item.brand, ...forWhat(item), !item.sure && t('unsure')].filter(Boolean).join(' · ');
const forWhat = (item) => {
  const others = item.lines.filter((x) => lower(x) !== lower(item.name)).map(lower);
  return others.length ? [t('forWhat', others.join(', '))] : [];
};

function search(item) {
  const href = searchUrl(cart.store, item.lines[0]);
  if (!href) return;
  if (fills()) hunt = item; // what is put in the cart now is for this line
  visit(href).catch(console.error);
  draw();
}
const searchButton = (item, props) =>
  searchUrl(cart.store, item.lines[0]) &&
  button(t('search'), () => search(item), {
    key: `search${item.ids[0]}`,
    ariaLabel: `${t('search')} : ${item.lines[0]}`,
    disabled: Boolean(job),
    ...props,
  });
const asideButton = (item) =>
  isHunted(item)
    ? round(
        'close',
        t('cancelSearch'),
        () => {
          hunt = null;
          draw();
        },
        { key: `aside${item.ids[0]}` },
      )
    : round('close', `${t('ignore')} : ${item.name ?? item.lines[0]}`, () => leaveAside(item), {
        key: `aside${item.ids[0]}`,
        disabled: Boolean(busyWith(item)),
      });

const group = (title, lines) =>
  lines.length ? [node('h2', { textContent: title }), node('ul', {}, ...lines)] : [];

function addLine(item) {
  const id = `tick${item.ids[0]}`;
  const text = node(
    'span',
    { className: 'grow' },
    node('span', { className: 'name', textContent: item.name }),
    node('span', { className: 'sub', textContent: words(item) || t('onList') }),
  );
  const end = node(
    'span',
    { className: 'end' },
    node('b', { className: item.packs > 1 ? 'many' : '', textContent: `× ${item.packs}` }),
    node('span', {
      className: 'sub',
      textContent: item.price ? euros(item.price * item.packs) : t('noPrice'),
    }),
  );
  if (!fills()) return node('li', { className: 'item bare' }, text, searchButton(item));
  const now = busyWith(item) === 'working' ? ' now' : '';
  return node(
    'li',
    {},
    node(
      'label',
      { className: `item${isTicked(item) ? '' : ' off'}${now}` },
      node('input', {
        type: 'checkbox',
        key: id,
        checked: isTicked(item),
        disabled: Boolean(job),
        onchange: (e) => tick([item], e.target.checked),
      }),
      text,
      end,
    ),
  );
}

function addStep({ add }) {
  if (!add.length) return [node('p', { className: 'none', textContent: t('nothingToAdd') })];
  const ticked = add.filter(isTicked);
  const { sum } = estimate(ticked);
  const all = node('input', {
    type: 'checkbox',
    key: 'all',
    checked: ticked.length === add.length,
    indeterminate: ticked.length > 0 && ticked.length < add.length,
    disabled: Boolean(job),
    onchange: (e) => tick(add, e.target.checked),
  });
  const count =
    ticked.length === add.length ? tn('everything', add.length) : tn('someOf', add.length, ticked.length);
  return [
    fills()
      ? node(
          'label',
          { className: 'item all' },
          all,
          node('span', { textContent: count }),
          node('span', { textContent: sum ? t('about', Math.round(sum)) : '' }),
        )
      : node('p', { className: 'hint center', textContent: t('linksOnly', cart.store.name) }),
    ...byAisle(add, cart.aisles).flatMap(({ name, items }) =>
      group(name || t('toClassify'), items.map(addLine)),
    ),
  ];
}

/** R-CART-05: three products to choose from. */
function chooseCard(item, { choices }) {
  const pick = (found, n) =>
    node(
      'div',
      { className: 'pick' },
      found.image
        ? node('img', { src: found.image, alt: '' })
        : node('span', { className: 'empty' }, icon('picture')),
      node(
        'span',
        { className: 'grow' },
        found.url?.startsWith(`${shop.origin}/`)
          ? node('a', {
              href: found.url,
              target: '_blank',
              rel: 'noopener',
              key: `see${item.ids[0]}-${n}`,
              textContent: [found.name, found.brand].filter(Boolean).join(', '),
              onclick(e) {
                if (job || e.ctrlKey || e.metaKey || e.shiftKey) return; // in a new tab: ours is busy
                e.preventDefault();
                visit(found.url).catch(console.error);
              },
            })
          : node('b', { textContent: found.name }),
        node('span', {
          className: 'hint',
          textContent: [
            found.size ? `${found.packs} × ${found.size}` : tn('packs', found.packs),
            found.price && euros(found.price * found.packs),
            !found.sure && t('unsure'),
            found.bought && t('bought'),
          ]
            .filter(Boolean)
            .join(' · '),
        }),
      ),
      button(t('take'), () => run([{ item, found }]), {
        className: `small${n ? '' : ' primary'}`,
        key: `take${item.ids[0]}-${n}`,
        ariaLabel: `${t('take')} : ${found.name}`,
        disabled: Boolean(busyWith(item)),
      }),
    );
  return node(
    'li',
    { className: `card choose${isHunted(item) ? ' peach' : ''}` },
    node(
      'div',
      {},
      ...needOf(item),
      node('p', {
        className: 'hint',
        textContent: t('notSold', [item.name, item.brand].filter(Boolean).join(' ')),
      }),
    ),
    ...choices.map(pick),
    isHunted(item)
      ? node(
          'div',
          { className: 'line' },
          node('p', { className: 'grow', textContent: t('byHandHint', cart.store.name) }),
          asideButton(item),
        )
      : node(
          'div',
          { className: 'links' },
          searchButton(item, { textContent: t('searchOther'), className: 'link' }),
          button(t('ignore'), () => leaveAside(item), {
            className: 'link quiet',
            key: `aside${item.ids[0]}`,
            ariaLabel: `${t('ignore')} : ${item.name}`,
          }),
          busyWith(item) && node('span', { className: 'hint', textContent: t(busyWith(item)) }),
        ),
  );
}

function reviewLine(item, found) {
  const doing = busyWith(item);
  const again =
    item.ean &&
    button(t('retry'), () => run([{ item }]), {
      key: `again${item.ids[0]}`,
      ariaLabel: `${t('retry')} : ${item.name}`,
      disabled: Boolean(doing),
    });
  return node(
    'li',
    { className: isHunted(item) ? 'hunt' : 'need' },
    node(
      'div',
      { className: 'line' },
      node(
        'span',
        { className: 'grow' },
        node('b', { textContent: item.name ?? item.lines[0] }),
        item.packs && node('span', { className: 'much', textContent: ` × ${item.packs}` }),
      ),
      asideButton(item),
    ),
    node('p', {
      textContent: isHunted(item)
        ? t('byHandHint', cart.store.name)
        : doing
          ? t(doing)
          : t(found.result, found.qty ?? 0, found.wanted ?? item.packs ?? 1),
    }),
    !isHunted(item) && node('div', { className: 'line links' }, again, searchButton(item)),
  );
}

const freeLine = (item) =>
  node(
    'li',
    { className: isHunted(item) ? 'hunt' : 'need' },
    node(
      'div',
      { className: 'line' },
      node('span', { className: 'grow' }, ...needOf(item)),
      !isHunted(item) && searchButton(item),
      asideButton(item),
    ),
    isHunted(item) && node('p', { textContent: t('byHandHint', cart.store.name) }),
  );

function settleStep({ settle, aside }) {
  const kinds = { choose: [], review: [], gaps: [], free: [] };
  for (const item of settle) {
    const found = resultOf(item, state.results);
    if (!found) kinds.free.push(freeLine(item));
    else if (found.result === 'choose' && found.choices?.length) kinds.choose.push(chooseCard(item, found));
    else kinds[GAPS.includes(found.result) ? 'gaps' : 'review'].push(reviewLine(item, found));
  }
  return [
    !settle.length && node('p', { className: 'none', textContent: t('nothingToSettle') }),
    ...['choose', 'review', 'gaps', 'free'].flatMap((k) => group(t(`${k}Title`), kinds[k])),
    aside.length > 0 &&
      node(
        'p',
        { className: 'center' },
        button(
          tn('asideBack', aside.length),
          () => {
            state.aside = [];
            keepState();
            draw();
          },
          { className: 'link', key: 'back' },
        ),
      ),
  ];
}

const tickedLine = (name, sub, qty) =>
  node(
    'li',
    { className: 'item' },
    icon('check'),
    node(
      'span',
      { className: 'grow' },
      node('span', { className: 'name', textContent: name }),
      sub && node('span', { className: 'sub', textContent: sub }),
    ),
    node('b', { textContent: `× ${qty}` }),
  );

function cartLine(item) {
  const found = resultOf(item, state.results);
  const sub =
    found.result === 'hand'
      ? t('chosenByHand', lower(item.lines[0]))
      : found.former
        ? t('insteadOf', found.former)
        : words(item);
  return tickedLine(found.name ?? item.name ?? item.lines[0], sub, found.qty ?? '?');
}

/** In the cart, not on the list: the user may say which line it is for. */
function extraLine(product, { add, settle }) {
  const lines = [...settle, ...add];
  return node(
    'li',
    { className: 'item bare' },
    node(
      'span',
      { className: 'grow' },
      node('span', { className: 'name', textContent: product.name }),
      node('span', { className: 'sub', textContent: t('notOnList', product.qty ?? '?') }),
    ),
    lines.length > 0 &&
      node(
        'select',
        {
          key: `extra${product.ean}`,
          ariaLabel: `${t('attach')} : ${product.name}`,
          disabled: Boolean(job),
          onchange(e) {
            state.extra = state.extra.filter((x) => x !== product);
            const checked = state.checked;
            attach(lines[Number(e.target.value)], product);
            state.checked = checked; // said by the user, and seen in the cart
            keepState();
            draw();
          },
        },
        node('option', { textContent: t('attach'), value: '', disabled: true, selected: true }),
        ...lines.map((x, i) => node('option', { value: i, textContent: x.lines[0] })),
      ),
  );
}

function cartStep(where) {
  const { add, settle, cart: inside } = where;
  const left = add.length + settle.length;
  return [
    state.checked &&
      node(
        'div',
        { className: 'done', role: 'status' },
        icon('check'),
        node(
          'div',
          {},
          node('b', { textContent: left ? tn('inCart', inside.length) : t('allInCart') }),
          node('p', {
            textContent: left
              ? [settle.length && tn('toSettle', settle.length), add.length && tn('toAdd', add.length)]
                  .filter(Boolean)
                  .join(', ')
              : t('allRight'),
          }),
        ),
      ),
    ...group(
      t('extraTitle'),
      state.extra.map((x) => extraLine(x, where)),
    ),
    ...group(t('fromList'), inside.map(cartLine)),
    !inside.length && !state.extra.length && node('p', { className: 'none', textContent: t('cartEmpty') }),
  ];
}

function invoicesPage() {
  const store = cart?.store;
  const own = last && last.store === store?.id ? last : null;
  const count = (n, kind, className = '') =>
    node(
      'div',
      {},
      node('b', { className: n ? className : '', textContent: n }),
      node('span', { className: 'hint', textContent: tn(kind, n).replace(/^\d+ /, '') }),
    );
  const refused = (x) =>
    node(
      'div',
      { className: 'card peach' },
      node('b', { textContent: x.day ? t('refusedOf', date(x.day)) : t('refusedOne') }),
      node('p', { textContent: `${t(`why_${x.reason}`) || t('why_other')} ${t('nothingTaken')}` }),
      node(
        'div',
        { className: 'links' },
        button(t('openInvoice'), () => visit(x.url).catch(console.error), {
          className: 'link',
          disabled: Boolean(job),
        }),
        button(t('seeDiagnostic'), seeDiagnostic, { className: 'link' }),
      ),
    );
  return [
    node(
      'div',
      { className: 'pad' },
      node(
        'div',
        {},
        node('h1', { textContent: t('invoicesOf', store?.name ?? '') }),
        node('p', { className: 'much', textContent: t('invoicesWhy') }),
      ),
      own &&
        node(
          'div',
          { className: 'card' },
          node('b', { textContent: t('lastTime', date(own.at)) }),
          node(
            'div',
            { className: 'counts' },
            count(own.added, 'added', 'good'),
            count(own.known, 'known'),
            count(own.refused.length, 'refused', 'few'),
          ),
        ),
      ...(own?.refused ?? []).map(refused),
      node('p', {
        className: 'hint',
        textContent: store && !fills() ? t('noInvoices', store.name) : t('invoicesLimit', INVOICES),
      }),
    ),
  ];
}

function linkCard() {
  if (!settings.token) return null;
  const known = link?.state;
  if (!known) return node('p', { className: 'hint', textContent: t('linkChecking') });
  const bad = known !== 'ok';
  return node(
    'div',
    { className: `done${bad ? ' bad' : ''}`, role: 'status' },
    icon(bad ? 'alert' : 'check'),
    node(
      'div',
      {},
      node('b', { textContent: t(bad ? 'notLinked' : 'linked') }),
      node('p', {
        textContent: bad
          ? t(known === 'token' ? 'badToken' : 'noServer')
          : link.access
            ? t(`access_${link.access}`)
            : '',
      }),
    ),
  );
}

let form = null; // what is being typed is not drawn again
function settingsPage() {
  const field = (id, props) =>
    node(
      'label',
      { className: 'field' },
      t(id),
      node('input', { id, required: true, autocomplete: 'off', ...props }),
    );
  form ??= node(
    'form',
    { id: 'settings', onsubmit: connect },
    field('server', {
      type: 'url',
      placeholder: 'https://itadaki.example.test',
      value: settings.server ?? '',
    }),
    field('token', { type: 'password', value: settings.token ?? '' }),
    node('p', { className: 'hint', textContent: t('tokenHint') }),
  );
  const version = chrome.runtime.getManifest().version;
  return [
    node(
      'div',
      { className: 'pad' },
      node('h1', { textContent: t('settings') }),
      linkCard(),
      form,
      node(
        'div',
        { className: 'part line' },
        node(
          'span',
          { className: 'grow' },
          node('b', { id: 'version', textContent: t('version', version) }),
          node('span', {
            className: 'sub',
            textContent: news.version ? t('newVersion', news.version) : settings.token ? t('upToDate') : '',
          }),
        ),
        settings.token && button(t('byHand'), download, { key: 'byhand' }),
      ),
      node(
        'details',
        {
          className: 'part',
          id: 'diagnostic',
          open: diagnostic,
          ontoggle: (e) => (diagnostic = e.target.open),
        },
        node(
          'summary',
          { key: 'diagnostic' },
          node('b', { textContent: t('diagnostic') }),
          node('span', { className: 'hint', textContent: `, ${tn('incidents', kept.length)}` }),
        ),
        node('p', { className: 'hint', textContent: t('diagnosticHint') }),
        kept.length > 0 &&
          node(
            'ul',
            { className: 'card incidents' },
            ...kept.map((x) =>
              node(
                'li',
                {},
                node('b', { textContent: x.title }),
                node('p', {
                  className: 'hint',
                  textContent: [date(x.at), x.text].filter(Boolean).join(', '),
                }),
              ),
            ),
          ),
        kept.length > 0 &&
          node(
            'div',
            { className: 'line' },
            button(t('copy'), copyIncidents, { key: 'copy' }),
            button(
              t('forget'),
              async () => {
                await forget();
                kept = [];
                draw();
              },
              { className: 'small quiet', key: 'forget' },
            ),
          ),
      ),
    ),
  ];
}
let diagnostic = false; // unfolded

async function copyIncidents() {
  await navigator.clipboard.writeText(JSON.stringify(kept, null, 1));
  say(t('copied'), t('copiedHint'));
}
async function seeDiagnostic() {
  diagnostic = true;
  await show('settings');
  $('diagnostic').scrollIntoView();
  $('diagnostic').querySelector('summary').focus();
}

/** R-EXT-04: on the three pages, as long as Itadaki holds a version after ours. */
function drawNews() {
  const { version, got } = news;
  $('update').hidden = !version && !got;
  if ($('update').hidden) return;
  const own = chrome.runtime.getManifest().version;
  const itself = canUpdate() && !news.byHand && !got;
  redraw($('update'), [
    node('b', { textContent: got ? t('downloaded') : t('notUpToDate') }),
    node('p', { textContent: got ? t('downloadedHint') : t('versions', own, version) }),
    node(
      'div',
      { className: 'line' },
      itself
        ? button(t('update'), updateMyself, { key: 'update' })
        : button(t('download'), download, { key: 'download' }),
      !itself && button(t('restart'), restart, { key: 'restart', disabled: Boolean(job) }),
    ),
  ]);
}

let drawnFoot = '';
/** The one main action of the moment. Drawn again only when it changes: what it says would be read aloud again. */
function drawFoot() {
  const parts = foot();
  $('foot').hidden = !parts;
  const now = JSON.stringify([page, job, asking?.why, going, parts?.key]);
  if (!parts || now === drawnFoot) {
    if (!parts) drawnFoot = '';
    return;
  }
  drawnFoot = now;
  redraw($('foot'), parts.nodes);
}
const wide = (text, onclick, props) =>
  node('button', { type: 'button', className: 'wide', key: 'main', textContent: text, onclick, ...props });
const side = (text, onclick, props) =>
  node('button', { type: 'button', className: 'side', key: 'side', textContent: text, onclick, ...props });
const row = (...children) => node('div', { className: 'line' }, ...children);

function foot() {
  const stopButton = side(t('stop'), stop);
  if (page === 'settings') {
    const save = wide(t('save'), null, { type: 'submit' });
    save.setAttribute('form', 'settings');
    return { key: 'save', nodes: [row(save)] };
  }
  const mine = page === 'invoices' ? job === 'invoices' : job === 'fill' || job === 'check';
  if (asking && mine)
    return {
      nodes: [
        node(
          'div',
          { role: 'alert' },
          node('b', { className: 'ask', textContent: t(`${asking.why}Title`, cart.store.name) }),
          node('p', { textContent: t(asking.why, cart.store.name) }),
        ),
        row(wide(t('goOn'), asking.end), stopButton),
      ],
    };
  if (page === 'invoices') {
    if (!fills()) return null;
    if (mine) return { nodes: [row(wide(t('invoicesReading'), null, { disabled: true }), stopButton)] };
    return {
      key: String(Boolean(job)),
      nodes: [row(wide(t('getInvoices'), readInvoices, { disabled: Boolean(job) }))],
    };
  }
  if (mine)
    return {
      nodes: [
        row(
          node(
            'div',
            { className: 'grow', role: 'status' },
            node(
              'div',
              { className: 'going' },
              node('b', { className: 'name', textContent: going?.name ?? t('checking') }),
              going && node('span', { textContent: t('progress', going.n, going.of) }),
            ),
            going && progress(going),
          ),
          stopButton,
        ),
      ],
    };
  if (!fills() || !cart || cart.ready.length + cart.missing.length === 0) return null;
  const { add, settle } = places();
  const n = picked().length;
  const seeCart = () => visit(shop.origin + shopOf(cart.store).cart).catch(console.error);
  const off = { disabled: Boolean(job) };
  const key = JSON.stringify([n, add.length, settle.length, state.checked, state.tried, Boolean(job)]);
  if (n || (add.length && !state.tried))
    return {
      key,
      nodes: [
        node('p', { className: 'hint', textContent: t('readyHint', cart.store.domain) }),
        row(
          wide(t('fill', n), () => run(picked().map((item) => ({ item }))), { disabled: Boolean(job) || !n }),
        ),
      ],
    };
  if (state.checked)
    return {
      key,
      nodes: [
        node('p', { className: 'hint', textContent: t('payHint', cart.store.domain) }),
        row(
          wide(t('pay'), seeCart, off),
          node(
            'button',
            {
              type: 'button',
              className: 'side only',
              key: 'side',
              ariaLabel: t('checkAgain'),
              title: t('checkAgain'),
              onclick: checkCart,
              ...off,
            },
            icon('again'),
          ),
        ),
      ],
    };
  return {
    key,
    nodes: [
      node('p', {
        textContent: settle.length
          ? tn('leftToSettle', settle.length)
          : add.length
            ? tn('leftUnticked', add.length)
            : t('allSettled'),
      }),
      row(wide(t('check'), checkCart, off), side(t('see'), seeCart, { ...off, ariaLabel: t('seeCart') })),
    ],
  };
}
function progress({ n, of }) {
  const bar = node('div', {});
  bar.style.width = `${((n - 1) / of) * 100}%`;
  return node('div', { className: 'progress' }, bar);
}

let drawnPage = '';
/** Everything on screen, from the cart, the ticks and the results. */
function draw() {
  for (const b of document.querySelectorAll('header [data-page]')) {
    if (b.dataset.page === page) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  drawNews();
  $('where').hidden = page !== 'cart';
  const where = places();
  const stores = cart?.stores ?? [];
  $('store').hidden = stores.length < 2;
  $('store').replaceChildren(
    ...stores.map((s) => node('option', { value: s.id, textContent: s.name, selected: s === cart.store })),
  );
  for (const id of ['before', 'after', 'store']) $(id).disabled = Boolean(job);
  redraw(
    $('steps'),
    STEPS.map((k) => {
      const b = node(
        'button',
        {
          type: 'button',
          key: k,
          onclick() {
            state.step = k;
            keepState();
            draw();
          },
        },
        node('span', {
          className: k === 'settle' && where[k].length ? 'some' : '',
          textContent: where[k].length,
        }),
        t(`step_${k}`),
      );
      b.setAttribute('aria-pressed', String(state.step === k));
      return b;
    }),
  );
  $('steps').hidden = !cart || Boolean(info);
  const views = { add: addStep, settle: settleStep, cart: cartStep };
  const shown = page === 'cart' ? `cart ${start} ${state.step}` : page;
  if (shown !== drawnPage) $('page').scrollTop = 0;
  drawnPage = shown;
  redraw(
    $('page'),
    page === 'settings'
      ? settingsPage()
      : page === 'invoices'
        ? invoicesPage()
        : !cart || info
          ? [node('p', { className: 'none', textContent: info })]
          : views[state.step](where),
  );
  drawFoot();
}

async function show(which) {
  if (which !== 'settings') form = null;
  page = settings.token ? which : 'settings';
  if (page === 'settings') {
    kept = await incidents();
    askLink();
  }
  draw();
}

// ---------------------------------------------------------------- the list

const openSettings = () => show('settings');
/** Itadaki does not answer, or refuses: what to do is in the settings. */
const sayLink = (e, again) =>
  say(t('noList_title'), e.status === 401 || e.status === 403 ? t('badToken') : t('noServer'), {
    bad: true,
    acts: [
      [t('retry'), again],
      [t('settings'), openSettings],
    ],
  });

/** quiet: the list shown stays on screen until the new one comes. */
async function load(quiet = false) {
  if (!job) checkVersion();
  if (!quiet) {
    cart = null;
    hunt = null;
    info = t('loading');
    draw();
  }
  try {
    const api = client(settings);
    start ||= await api.currentWeek();
    const asked = start;
    const read = await api.cart(asked, settings.store);
    if (job || asked !== start) return; // meanwhile, the user moved on
    const other = !cart || cart.store?.id !== read?.store?.id || cart.start !== read?.start;
    cart = read;
    if (other) state = { ...FRESH(), ...(await chrome.storage.session.get(keyOf()))[keyOf()] };
    given.clear(); // two lines with the same product are now one
    if (cart) adopt(cart, state.results);
    keepState();
    if (!cart) info = t('noWeek');
    else if (!cart.store) info = t('noStore');
    else if (!(cart.ready.length + cart.missing.length)) info = t('noList');
    else info = '';
  } catch (e) {
    console.warn(e);
    cart = null;
    info = t('noList_title');
    sayLink(e, () => load());
  }
  const day = { day: 'numeric', month: 'short', timeZone: 'UTC' };
  $('week').textContent = start
    ? t('week', new Date(`${start}T12:00:00Z`).toLocaleDateString(t('locale'), day))
    : '';
  draw();
}

/** R-CART-04: a list made or changed in Itadaki shows by itself. */
async function follow() {
  if (!job && settings.token && start && page !== 'settings' && document.visibilityState === 'visible') {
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

// ---------------------------------------------------------------- one job at a time in the tab of the store

const outline = () =>
  ask('outline').catch((e) => {
    if (e instanceof Stopped) throw e;
    return String(e);
  });

/** Why it stopped: by the user, or by itself, which is an incident. done: what stays. */
async function sayStop(kind, e, again, done = '') {
  if (e instanceof Stopped) return say(t(`stopped_${kind}`), done);
  console.error(e);
  const closed = await chrome.tabs.get(tabId).then(
    () => false,
    () => true,
  );
  const why = closed ? t('tabClosed', cart.store.name) : t('unexpected');
  await note(t(`stopped_${kind}`), why, { error: String(e) });
  say(t(`stopped_${kind}`), [why, done].filter(Boolean).join(' '), {
    bad: true,
    acts: [
      [t('retry'), again],
      [t('seeDiagnostic'), seeDiagnostic],
    ],
  });
}

async function inStore(kind, work, again) {
  if (job || !cart?.store) return;
  stopped = false;
  job = kind;
  hush();
  draw();
  try {
    tabId = (await storeTab()).id;
    await work();
  } catch (e) {
    await sayStop(kind, e, again);
  }
  job = '';
  draw();
}
const failure = (title, detail, again) =>
  say(title, detail, {
    bad: true,
    acts: [
      [t('retry'), again],
      [t('seeDiagnostic'), seeDiagnostic],
    ],
  });

// ---------------------------------------------------------------- filling

const jobs = []; // { item, found }: found = the product chosen instead
let asked = 0;

/** R-CART-06: what was put in the cart instead is taken again the next weeks. */
async function keep(item, { image, page, amount, amount_unit, packs, sure, ...found }) {
  try {
    await client(settings).keep(cart, item, found);
    return true;
  } catch (e) {
    console.warn('choice not kept', e);
    remark = e.status === 403 ? 'notKept' : 'keepFailed';
    return false;
  }
}

/** One product. @returns {string} what happened to it */
async function one({ item, found }) {
  shop.line = item.ids[0];
  const r = found ? await fillInstead(found, shop, pause) : await fillOne(item, shop, pause);
  const { instead } = r;
  if (!DONE.includes(r.result)) {
    const shape = r.choices?.length
      ? undefined
      : await ask('outline', found?.ean ?? item.ean).catch((e) => {
          if (e instanceof Stopped) throw e;
          return String(e);
        });
    const text = r.choices?.length ? tn('othersFound', r.choices.length) : t(r.result, r.qty, r.packs);
    const { choices, ...rest } = r;
    await note(item.name, text, { ean: item.ean, ...rest, choices: choices?.length, page: shape });
  }
  const known = instead && r.qty > 0 ? await keep(item, instead) : false;
  setResult(item, {
    result: r.result,
    qty: r.qty,
    packs: known ? null : item.packs,
    ...(r.choices?.length && { choices: r.choices }),
    ...(instead && {
      ean: instead.ean,
      name: [instead.name, instead.size].filter(Boolean).join(', '),
      former: item.name,
    }),
  });
  return r.result;
}

/** Fills the cart; what is asked meanwhile waits for its turn. */
async function run(more) {
  for (const { item } of more) setBusy(item, 'queued');
  jobs.push(...more);
  asked += more.length;
  if (job) return draw();
  stopped = false;
  job = 'fill';
  remark = '';
  hunt = null;
  state.tried = true;
  hush();
  const count = {};
  const doneSoFar = () => DONE.reduce((sum, k) => sum + (count[k] ?? 0), 0);
  try {
    tabId = (await storeTab()).id;
    for (let n = 1; jobs.length; n++) {
      const now = jobs.shift();
      going = { name: now.found?.name ?? now.item.name, n, of: asked };
      setBusy(now.item, 'working');
      draw();
      const result = await one(now);
      count[result] = (count[result] ?? 0) + 1;
      setBusy(now.item, '');
    }
    const good = doneSoFar();
    const choose = count.choose ?? 0;
    const review = asked - good - choose;
    const rest = [choose && tn('toChoose', choose), review && tn('toReview', review)]
      .filter(Boolean)
      .join(', ');
    const detail = [rest && `${rest}.`, remark && t(remark)].filter(Boolean).join(' ');
    if (good) say(tn('filled', good), detail || t('thenCheck'));
    else failure(t('nothingFilled'), detail, () => run(picked().map((item) => ({ item }))));
    if (page === 'cart') state.step = places().settle.length ? 'settle' : 'cart';
  } catch (e) {
    // What was not done is as before: « Try again » takes it up where it stopped.
    await sayStop(
      'fill',
      e,
      () => run(picked().map((item) => ({ item }))),
      tn('stayInCart', places().cart.length),
    );
  }
  jobs.length = 0;
  busy.clear();
  asked = 0;
  going = null;
  job = '';
  keepState();
  draw();
}

// ---------------------------------------------------------------- by hand (R-CART-10)

/** This product, that the user put in the cart, is the one of this line. */
async function attach(item, found) {
  const { qty, ...product } = found;
  const own = bare(item.ean ?? '') === bare(found.ean);
  setResult(item, {
    result: 'hand',
    qty: qty ?? null,
    packs: own ? item.packs : null,
    ean: found.ean,
    name: found.name,
  });
  draw();
  remark = '';
  if (!own) await keep(item, product);
  if (remark) say(t('attached', found.name), t(remark));
}

/** While the user looks for a product by hand: what they put in the cart is recognised. */
async function watch() {
  const item = hunt;
  if (item && !job && cart && fills() && document.visibilityState === 'visible') {
    try {
      tabId = tabs.get(cart.store.id);
      stopped = false;
      const seen = (await ask('hand')) ?? [];
      const was = resultOf(item, state.results);
      const said = was?.result === 'hand' ? was : null;
      const former = said && seen.find((x) => x.ean === said.ean);
      // The first one put in the cart is the one of the line; another takes its place only once it is taken off.
      const found = said && former?.qty !== 0 ? former : seen.find((x) => x.qty !== 0);
      if (found && item === hunt && !job) {
        if (said?.ean !== found.ean) await attach(item, found);
        else if (said.qty !== (found.qty ?? null)) {
          setResult(item, { ...said, qty: found.qty ?? null });
          draw();
        }
      }
    } catch (e) {
      console.info('page not read, tried again soon', e);
    }
  }
  setTimeout(watch, HAND);
}

// ---------------------------------------------------------------- the last check (R-CART-11)

/** Reads a page again and again until it stays the same; a check for robots waits for the user. */
async function settle(url, action, size) {
  for (;;) {
    await shop.go(url);
    let same = 0;
    let before = -1;
    let seen = null;
    for (let i = 0; i < 40 && same < (before > 0 ? 6 : 16); i++) {
      seen = await ask(action).catch((e) => {
        if (e instanceof Stopped) throw e;
        console.info('page not ready', e);
        return null;
      });
      const now = seen ? size(seen) : -1;
      same = now === before ? same + 1 : 0;
      before = now;
      if (seen?.state === 'challenge' || seen?.challenge) break;
      await sleep(250);
    }
    if (seen?.state !== 'challenge' && !seen?.challenge) return seen;
    await pause('challenge');
  }
}

const checkCart = () =>
  inStore(
    'check',
    async () => {
      const all = new Map(); // a long page may forget its first products once scrolled
      const seen = await settle(shop.origin + shopOf(cart.store).cart, 'cart', (s) => {
        for (const p of s.items) all.set(p.ean, p);
        return all.size;
      });
      const found = [...all.values()].filter((p) => p.qty !== 0);
      if (!found.length && seen?.state !== 'nothing') {
        await note(t('cartUnread'), '', { check: 'cart not read', page: await outline() });
        return failure(t('cartUnread'), t('cartUnreadHint'), checkCart);
      }
      const { results, extra } = judge(cart, state, found);
      Object.assign(state.results, results);
      state.extra = extra;
      state.checked = true;
      state.tried = true;
      if (Object.values(results).some((r) => r.result === 'gapUnread'))
        await note(t('numbersUnread'), '', { check: 'numbers not read', page: await outline() });
      if (page === 'cart') state.step = 'cart';
      keepState();
    },
    checkCart,
  );

// ---------------------------------------------------------------- the invoices (R-INV-02)

const readInvoices = () =>
  inStore(
    'invoices',
    async () => {
      // A link to an invoice alone may be a page of help: the orders are given the time to be drawn.
      const size = (s) => (s.orders.length + s.closed ? s.invoices.length + s.orders.length + s.closed : 0);
      const api = client(settings);
      const have = await api.invoicesKnown(cart);
      const out = { at: new Date().toISOString(), store: cart.store.id, added: 0, known: 0, refused: [] };
      const some = () => out.added + out.known + out.refused.length > 0;
      const tried = new Set();
      const skipped = new Set(); // R-INV-04: already in Itadaki, by the number of their link
      let fetched = 0;
      let closed = 0; // buttons that speak of an invoice without saying where it is
      const isKnown = (url) => {
        const number = numberIn(url, have);
        if (number && !skipped.has(number)) {
          skipped.add(number);
          out.known++;
        }
        return Boolean(number);
      };
      /** Sends the invoices this page links to. */
      const take = async (seen) => {
        closed += seen?.closed ?? 0;
        for (const url of seen?.invoices ?? []) {
          if (tried.has(url) || isKnown(url) || fetched >= INVOICES) continue;
          tried.add(url);
          const text = await ask('pdf', url).catch((e) => {
            if (e instanceof Stopped) throw e;
            console.warn('invoice not read', e);
            return '';
          });
          if (!text) {
            // A page of help also speaks of invoices; the page that makes one is opened.
            if (seen.making.includes(url)) await take(await settle(url, 'invoices', size));
            continue;
          }
          fetched++;
          const pdf = new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))]);
          try {
            const { known } = await api.invoice(cart, pdf);
            known ? out.known++ : out.added++;
          } catch (e) {
            if (e.status === 401 || e.status === 403) throw e;
            console.warn('invoice refused', e);
            const { reason = 'other', ...about } = e.about ?? {};
            const name = new URL(url).pathname.split('/').at(-1).slice(0, 200);
            out.refused.push({ reason, ...about, name, url });
            const gap =
              about.read !== undefined ? { gap: Math.round((about.read - about.printed) * 100) / 100 } : {};
            await note(t('refusedOne'), t(`why_${reason}`), {
              check: 'invoice refused',
              reason,
              http: e.status,
              ...gap,
            });
          }
        }
      };
      const close = async () => {
        if (!some()) return;
        last = out;
        await chrome.storage.local.set({ last });
        const refused = out.refused.map(({ url, ...x }) => x);
        await api.retrieval(cart, { ...out, refused }).catch((e) => console.info('not kept by Itadaki', e));
      };
      try {
        const first = await settle(shop.origin + shopOf(cart.store).orders, 'invoices', size);
        await take(first);
        if (!some())
          for (const order of (first?.orders ?? []).slice(0, ORDERS))
            if (!isKnown(order)) await take(await settle(order, 'invoices', size));
      } catch (e) {
        await close(); // what was sent is sent
        if (e.status === 401 || e.status === 403)
          return say(t('invoicesRight'), t('invoicesRightHint'), {
            bad: true,
            acts: [[t('settings'), openSettings]],
          });
        throw e;
      }
      await close();
      if (!some()) {
        await note(t('invoicesNone'), '', { check: 'invoices', closed, page: await outline() });
        return failure(t('invoicesNone'), t('invoicesNoneHint'), readInvoices);
      }
      const refused = out.refused.length;
      if (!(out.added + out.known)) return failure(tn('refusedMany', refused), t('reasonHere'), readInvoices);
      const detail = [out.known && tn('known', out.known), refused && tn('refused', refused)]
        .filter(Boolean)
        .join(', ');
      say(out.added ? tn('addedMany', out.added) : t('noNewInvoice'), detail && `${detail}.`);
    },
    readInvoices,
  );

// ---------------------------------------------------------------- a new version (R-EXT-02 to R-EXT-04)

async function checkVersion() {
  news.version = settings.server ? await newVersion(settings.server) : '';
  draw();
}

/** R-EXT-04: straight from Itadaki, with the token: a plain link would leave without it. */
async function download() {
  try {
    saveFile(await client(settings).file());
    news.got = true;
    hush();
  } catch (e) {
    console.warn('no file', e);
    say(t('noDownload'), e.status === 401 ? t('badToken') : t('noServer'), {
      bad: true,
      acts: [[t('retry'), download]],
    });
  }
  draw();
}

/** Starts again with the files now in its folder; said once done. */
async function restart() {
  if (job) return;
  await chrome.storage.local.set({ former: chrome.runtime.getManifest().version });
  chrome.runtime.reload();
}

async function updateMyself() {
  if (job) return;
  try {
    await updateHere(settings.server);
    say(t('updated'), t('updatedHint'));
    await sleep(1500); // the time to read it: the restart closes this panel
    await restart();
  } catch (error) {
    if (error.name === 'AbortError') return; // no folder chosen
    console.warn('no update', error);
    const wrong = error instanceof WrongFolder;
    if (!wrong) news.byHand = true;
    say(t('updateFailed'), t(wrong ? 'wrongFolder' : 'updateFailedHint'), {
      bad: true,
      acts: wrong ? [[t('retry'), updateMyself]] : [],
    });
    draw();
  }
}

// ---------------------------------------------------------------- settings

async function askLink() {
  if (!settings.token) return;
  link = null;
  link = await client(settings)
    .access()
    .then(
      (access) => ({ state: 'ok', access }),
      (e) => ({ state: e.status === 401 || e.status === 403 ? 'token' : 'server' }),
    );
  draw();
}

async function connect(e) {
  e.preventDefault();
  const server = new URL($('server').value).origin;
  // Asked by the browser, for this address only.
  if (!(await chrome.permissions.request({ origins: [`${server}/*`] }))) return;
  settings = { ...settings, server, token: $('token').value.trim() };
  await chrome.storage.local.set({ server, token: settings.token });
  start = '';
  hush();
  await show('cart');
  load();
}

for (const b of document.querySelectorAll('header [data-page]')) b.onclick = () => show(b.dataset.page);
$('before').onclick = () => move(-7);
$('after').onclick = () => move(7);
$('store').onchange = async (e) => {
  settings.store = e.target.value;
  await chrome.storage.local.set({ store: settings.store });
  load();
};

document.documentElement.lang = t('locale');
for (const e of document.querySelectorAll('[data-t]')) e.textContent = t(e.dataset.t);
for (const e of document.querySelectorAll('[data-label]')) {
  e.ariaLabel = t(e.dataset.label);
  if (e.tagName === 'BUTTON') e.title = e.ariaLabel;
}
const stored = await chrome.storage.local.get(['server', 'token', 'store', 'last', 'former']);
settings = { server: stored.server, token: stored.token, store: stored.store };
last = stored.last ?? null;
await show('cart');
if (settings.token) load();
if (stored.former) {
  await chrome.storage.local.remove('former');
  const { version } = chrome.runtime.getManifest();
  if (version !== stored.former) say(t('upToDateNow'), t('loaded', version));
}
setTimeout(watch, HAND);
setTimeout(follow, CHECK);
