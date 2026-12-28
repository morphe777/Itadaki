// Runs INSIDE a page of the store: must stay self-contained (chrome.scripting sends its source alone).

/**
 * R-CART-01: only the product whose page address holds the exact barcode is ever touched.
 * action: look | add | plus | list | outline. rules: the `page` of the store (stores.js)
 */
export function inPage(action, ean, rules) {
  const bare = (code) => code.replace(/^0+/, '');
  const eanIn = (url) => bare(url.match(new RegExp(rules.ean))?.[1] ?? '');
  const wanted = bare(ean);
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

  const here = eanIn(location.href) === wanted;
  /** Does this control belong to our product? The closest block that links to products tells which one. */
  const ours = (e) => {
    for (let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const found = links(a);
      if (found.length) return found.every((x) => x === wanted);
      if (a === root) break;
    }
    return here;
  };
  const controls = [...root.querySelectorAll('button, [role="button"]')].filter((b) => shown(b) && ours(b));

  /** The « - 2 + » of a product already in the cart: a number with a button right before and right after it. The
   *  buttons may be pictures without a name. */
  const counter = () => {
    const numberIn = (text) =>
      text.trim().match(/^(?:x\s*)?(\d{1,3})(?:\s*(?:x|articles?|unités?|pièces?))?$/i)?.[1];
    const isBefore = (x, y) => Boolean(x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING);
    const places = [
      ...root.querySelectorAll('input, [role="spinbutton"], span, div, p, output, strong, b'),
    ].filter(
      (e) => !e.children.length && !/radio|checkbox/.test(e.type ?? '') && !e.closest('button') && shown(e),
    );
    for (const e of places) {
      const qty = numberIn(String(e.value ?? e.getAttribute('aria-valuenow') ?? e.textContent));
      if (qty === undefined || !ours(e)) continue;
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

  const count = counter();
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
  if (action === 'list') {
    // R-CART-05: the products on the page, to choose from.
    const all = new Map();
    for (const a of root.querySelectorAll(rules.link)) {
      const code = a.href.match(new RegExp(rules.ean))?.[1];
      if (!code || all.has(code) || !shown(a)) continue;
      const card = cardOf(a);
      const text = (part) => (card.querySelector(rules[part])?.textContent ?? '').replace(/\s+/g, ' ').trim();
      const picture = card.querySelector('img');
      const url = new URL(a.href);
      all.set(code, {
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
    return [...all.values()].filter((x) => x.name && !x.out).slice(0, 60);
  }
  if (action === 'outline') {
    // For a repair: the skeleton of the product and of the open windows. No header, no account, no typed text.
    const keep = ['id', 'class', 'role', 'type', 'aria-label', 'data-testid', 'href', 'disabled'];
    const draw = (e, depth) => {
      if (depth > 14 || /^(svg|script|style|img|picture)$/i.test(e.tagName)) return '';
      const attrs = keep
        .filter((k) => e.hasAttribute(k))
        .map((k) => `${k}="${e.getAttribute(k).slice(0, 120)}"`);
      const inner = [...e.children].map((c) => draw(c, depth + 1)).join('');
      const text = e.children.length ? '' : e.textContent.trim().slice(0, 60);
      return `<${[e.tagName.toLowerCase(), ...attrs].join(' ')}>${inner}${text}</>`;
    };
    const link = [...root.querySelectorAll(rules.link)].find((a) => shown(a) && eanIn(a.href) === wanted);
    const any = link ?? [...root.querySelectorAll(rules.link)].find(shown);
    const card = any ? cardOf(any) : here ? root : null;
    return {
      address: location.origin + location.pathname,
      title: document.title.slice(0, 80),
      products: new Set(links(root)).size,
      exact: Boolean(link) || here,
      card: card ? draw(card, 0).slice(0, 12_000) : '',
      buttons: card
        ? []
        : [...root.querySelectorAll('button')]
            .filter(shown)
            .slice(0, 30)
            .map((b) => label(b).slice(0, 60)),
      dialogs: dialogs.map((d) => [...d.querySelectorAll('button')].map((b) => label(b).slice(0, 60))),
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
