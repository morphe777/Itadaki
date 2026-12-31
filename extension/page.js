// Runs INSIDE a page of the store: must stay self-contained (chrome.scripting sends its source alone).

/**
 * R-CART-01: only the product whose page address holds the exact barcode is ever touched.
 * action: look | add | plus | list | cart | hand | invoices | pdf | outline. ean: for « pdf », the address to read. rules: the `page` of the store (stores.js)
 */
export function inPage(action, ean, rules) {
  const bare = (code) => code.replace(/^0+/, '');
  const eanIn = (url) => bare(url.match(new RegExp(rules.ean))?.[1] ?? '');
  const wanted = action === 'pdf' ? '' : bare(ean);
  const root = document.querySelector('main') ?? document.body;
  const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const label = (e) =>
    `${e.getAttribute('aria-label') ?? ''} ${e.textContent}`.replace(/\s+/g, ' ').trim().toLowerCase();
  const links = (e) => [...e.querySelectorAll(rules.link)].map((a) => eanIn(a.href)).filter(Boolean);
  const isMinus = (b) => /^(diminuer|réduire|retirer|enlever|supprimer|moins)\b|^[-−–]/.test(label(b));
  // « + Acheter » at Carrefour. Not the favourites, a list, an address.
  const isAdd = (b) =>
    /\b(acheter|ajouter)\b/.test(label(b)) &&
    !/\b(aux?|à (la|une|ma|mes)|une) (listes?|favoris|adresse|carte|avis)\b/.test(label(b));

  /** The block around a link that holds this product and no other. */
  const cardOf = (link) => {
    let card = link;
    while (card.parentElement && card.parentElement !== root) {
      if (new Set(links(card.parentElement)).size > 1) break;
      card = card.parentElement;
    }
    return card;
  };

  const pageOf = eanIn(location.href); // the page of one product
  const here = wanted !== '' && pageOf === wanted;
  /** The product a control belongs to: the closest block that links to products tells which one. '' = not one alone. */
  const productAt = (e) => {
    for (let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const found = new Set(links(a));
      if (found.size) return found.size === 1 ? [...found][0] : '';
      if (a === root) break;
    }
    return pageOf;
  };
  const controlsOf = (code, block = root) =>
    [...block.querySelectorAll('button, [role="button"]')].filter((b) => shown(b) && productAt(b) === code);
  const controls = wanted ? controlsOf(wanted) : [];

  /** The « - 2 + » of a product already in the cart: a number with a button right before and right after it. The
   *  buttons may be pictures without a name. */
  const counter = (code, controls, block = root) => {
    const numberIn = (text) =>
      text.trim().match(/^(?:x\s*)?(\d{1,3})(?:\s*(?:x|articles?|unités?|pièces?))?$/i)?.[1];
    const isBefore = (x, y) => Boolean(x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING);
    const places = [
      ...block.querySelectorAll('input, [role="spinbutton"], span, div, p, output, strong, b'),
    ].filter(
      (e) => !e.children.length && !/radio|checkbox/.test(e.type ?? '') && !e.closest('button') && shown(e),
    );
    for (const e of places) {
      const qty = numberIn(String(e.value ?? e.getAttribute('aria-valuenow') ?? e.textContent));
      if (qty === undefined || productAt(e) !== code) continue;
      let box = e.parentElement;
      for (let i = 0; i < 4 && box && box !== root; i++, box = box.parentElement) {
        const inside = controls.filter((b) => box.contains(b));
        const minus = inside.filter((b) => isBefore(b, e)).at(-1);
        const plus = inside.find((b) => isBefore(e, b));
        if (minus && plus && !isAdd(minus) && !isMinus(plus)) return { qty: Number(qty), box, plus };
      }
    }
    return null;
  };

  const count = wanted ? counter(wanted, controls) : null;
  const add = controls.find((b) => isAdd(b) && !count?.box.contains(b));
  const dialogs = [...document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"]')].filter(
    (d) => shown(d) && !d.closest('[id^="didomi"]'), // the cookie banner
  );

  if (action === 'add') {
    if (!add || add.disabled) return false;
    add.click();
    return true;
  }
  if (action === 'plus') {
    if (!count?.plus || count.plus.disabled) return false;
    count.plus.click();
    return true;
  }
  /** The products on the page: barcode as written, what their card says, and the card. */
  const productsHere = () => {
    const all = new Map();
    for (const a of root.querySelectorAll(rules.link)) {
      const code = a.href.match(new RegExp(rules.ean))?.[1];
      if (!code || all.has(code) || !shown(a)) continue;
      const card = cardOf(a);
      const text = (part) => (card.querySelector(rules[part])?.textContent ?? '').replace(/\s+/g, ' ').trim();
      // The badges (« PASS », « Club ») are pictures too, and come first: the product is the largest one.
      const area = (i) => i.getBoundingClientRect().width * i.getBoundingClientRect().height;
      const [picture] = [...card.querySelectorAll('img')].sort((x, y) => area(y) - area(x));
      const url = new URL(a.href);
      all.set(code, {
        card,
        ean: code,
        name: (text('name') || a.textContent.replace(/\s+/g, ' ').trim()).slice(0, 200),
        brand: text('brand').slice(0, 120),
        size: text('size').slice(0, 60),
        price:
          Number(
            text('price')
              .match(/\d+(?:[.,]\d+)?/)?.[0]
              .replace(',', '.'),
          ) || null,
        url: url.origin + url.pathname,
        image: [picture?.currentSrc, picture?.src].find((x) => x?.startsWith('https://')) ?? '',
        bought: Boolean(card.querySelector(rules.bought)),
        out:
          Boolean(card.querySelector(rules.seller)) || /indisponible|rupture|épuisé/i.test(card.textContent),
      });
    }
    return [...all.values()].filter((x) => x.name);
  };
  if (action === 'list') {
    // R-CART-05: to choose from.
    return productsHere()
      .filter((x) => !x.out)
      .map(({ card, ...x }) => x)
      .slice(0, 60);
  }
  /** How many are in the cart, as the page says; null = in the cart, but the number cannot be read. */
  const numberOf = (code, block) => {
    const inside = controlsOf(code, block);
    const number = counter(code, inside, block);
    if (number) return number.qty;
    if (inside.some(isAdd)) return 0;
    const field = [...block.querySelectorAll('select, input[type="number"]')].find(
      (e) => shown(e) && productAt(e) === code && /^\d{1,3}$/.test(e.value.trim()),
    );
    if (field) return Number(field.value);
    const said = block.textContent.match(/quantité\s*:?\s*(\d{1,3})\b/i)?.[1];
    return said === undefined ? null : Number(said);
  };
  if (action === 'cart') {
    // R-CART-11: the whole cart. Its end may only be drawn once it shows.
    window.scrollTo(0, document.body.scrollHeight);
    if (/^(un instant|just a moment)/i.test(document.title)) return { state: 'challenge', items: [] };
    return {
      state: /panier (est |actuellement )*vide|aucun (article|produit) dans (votre|le) panier/i.test(
        root.textContent,
      )
        ? 'nothing'
        : 'page',
      items: productsHere().map(({ card, ...x }) => ({ ...x, qty: numberOf(bare(x.ean), card) })),
    };
  }
  if (action === 'hand') {
    // R-CART-10: what the user puts in the cart by hand. Only a real click counts: a page that finishes loading also
    // goes from « Add » to « 2 in the cart ».
    if (!window.itadakiHand) {
      window.itadakiHand = new Set();
      document.addEventListener(
        'click',
        (e) => {
          const b = e.isTrusted && e.target instanceof Element && e.target.closest('button, [role="button"]');
          if (b && isAdd(b)) window.itadakiHand.add(productAt(b));
        },
        true,
      );
    }
    const named = productsHere();
    const title = document.querySelector('h1')?.textContent.replace(/\s+/g, ' ').trim() ?? '';
    return [...window.itadakiHand].filter(Boolean).flatMap((code) => {
      const seen = named.find((x) => bare(x.ean) === code);
      if (seen) {
        const { card, ...x } = seen;
        return [{ ...x, qty: numberOf(code, card) }];
      }
      if (code !== pageOf || !title) return [];
      const url = location.origin + location.pathname;
      const written = location.href.match(new RegExp(rules.ean))[1];
      const about = { ean: written, name: title.slice(0, 200), brand: '', size: '', price: null, url };
      return [{ ...about, qty: numberOf(code, root) }];
    });
  }
  if (action === 'invoices') {
    // R-INV-02: the links to invoices, and those to an order, that may hold its invoice.
    const all = [...root.querySelectorAll('a[href]')].filter(
      (a) => a.origin === location.origin && a.href.split('#')[0] !== location.href.split('#')[0],
    );
    const about = (x) => /\bfactures?\b/i.test(`${label(x)} ${x.getAttribute('href') ?? ''}`);
    const pick = (list) => [...new Set(list.map((a) => a.href))];
    const at = (rule) => pick(all.filter((a) => rule && new RegExp(rule).test(a.pathname)));
    return {
      challenge: /^(un instant|just a moment)/i.test(document.title),
      invoices: pick(all.filter(about)),
      orders: at(rules.order),
      making: at(rules.invoice), // pages that make an invoice: opened when they are not the invoice itself
      closed: [...root.querySelectorAll('button, [role="button"]')].filter((b) => shown(b) && about(b))
        .length,
    };
  }
  if (action === 'pdf') {
    // Read by the page itself: it is the user who is logged in to the store.
    if (new URL(ean).origin !== location.origin) return '';
    return fetch(ean, { credentials: 'include' })
      .then((r) => (r.ok ? r.arrayBuffer() : new ArrayBuffer(0)))
      .then((buffer) => {
        const bytes = new Uint8Array(buffer);
        if (bytes.length > 5_000_000 || String.fromCharCode(...bytes.slice(0, 4)) !== '%PDF') return '';
        let text = '';
        for (let i = 0; i < bytes.length; i += 8192)
          text += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return btoa(text);
      });
  }
  if (action === 'outline') {
    // For a repair: the skeleton of the product and of the open windows. No header, no account, no typed text.
    const keep = ['id', 'class', 'role', 'type', 'aria-label', 'data-testid', 'href', 'disabled'];
    const link =
      wanted && [...root.querySelectorAll(rules.link)].find((a) => shown(a) && eanIn(a.href) === wanted);
    const any = link || [...root.querySelectorAll(rules.link)].find(shown);
    // A page of the account, without a product: its shape only. No text, no label, no number.
    const secret = !any && !here;
    const hide = (text) => (secret ? text.replace(/\d/g, '#') : text);
    const draw = (e, depth) => {
      if (depth > 14 || /^(svg|script|style|img|picture)$/i.test(e.tagName)) return '';
      const attrs = keep
        .filter((k) => e.hasAttribute(k) && !(secret && k === 'aria-label'))
        .map((k) => `${k}="${hide(e.getAttribute(k)).slice(0, 120)}"`);
      const inner = [...e.children].map((c) => draw(c, depth + 1)).join('');
      const said = e.children.length ? '' : e.textContent.trim().slice(0, 60);
      const text = secret ? (said.match(/factures?|télécharger|détails?|quantité/gi) ?? []).join(' ') : said;
      return `<${[e.tagName.toLowerCase(), ...attrs].join(' ')}>${inner}${text}</>`;
    };
    const card = any ? cardOf(any) : root;
    return {
      address: location.origin + hide(location.pathname),
      title: document.title.slice(0, 80),
      products: new Set(links(root)).size,
      exact: Boolean(link) || here,
      card: draw(card, 0).slice(0, 12_000),
      dialogs: secret
        ? dialogs.length
        : dialogs.map((d) => [...d.querySelectorAll('button')].map((b) => label(b).slice(0, 60))),
    };
  }

  if (/^(un instant|just a moment)/i.test(document.title)) return { state: 'challenge' };
  const found = here || links(root).includes(wanted);
  if (!found) {
    const nothing = /\b(aucun|0) (résultat|produit)|pas trouvé|rien trouvé/i.test(root.textContent);
    const count = links(root).length;
    return { state: count || nothing ? 'other' : 'empty', count };
  }
  return {
    state: 'here',
    qty: add ? 0 : (count?.qty ?? null), // null: neither « Add » nor a counter
    canAdd: Boolean(add && !add.disabled),
    unavailable: !add && !count && /indisponible|rupture|épuisé/i.test(root.textContent),
    dialog: dialogs.length > 0,
  };
}
