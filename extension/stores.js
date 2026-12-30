// What the extension knows of each store, by its website. A store of Itadaki without an entry here still shows its
// list, with a link to the search of the store for each product; an entry is what lets its cart be filled.
// To add one: this entry, its address in `host_permissions` of the manifest, and its case in the end-to-end tests.
export const SHOPS = {
  'carrefour.fr': {
    origin: 'https://www.carrefour.fr',
    cart: '/cart/driveclcv',
    orders: '/mon-compte/mes-achats',
    search: '/s?q={q}', // when Itadaki has no search address for it
    // For page.js, inside the page: text only. `ean`: the barcode in the address of a product. The others: what a
    // product shows in a list of results.
    page: {
      link: 'a[href*="/p/"]',
      ean: '/p/[^?#]*?(\\d{8,14})/?(?:[?#]|$)',
      name: '[data-testid="product-card-title-container"] h3',
      brand: '[data-testid="product-card-title-container"] > span',
      size: '[data-testid="product-card-details-section"] [aria-label]',
      price: '[data-testid="product-price__amount--main"]',
      bought: '.is-already-purchased-tag',
      seller: 'a[href^="/v/"]', // sold by someone else: not in the Drive
      // The page of one order or of one receipt. Never `commander` nor `complement`: they order again.
      order: '^/mon-compte/mes-achats/(?:en-ligne/\\d[^/]*|en-magasin/.+)$',
      invoice: '^/services/facture/[^/]+$', // the page that makes an invoice
    },
  },
};

export const shopOf = (store) => SHOPS[store?.domain] ?? null;

/** The search of a store for these words; '' when nobody knows it. */
export function searchUrl(store, words) {
  const own = shopOf(store);
  const address = store?.search_url || (own ? own.origin + own.search : '');
  return address.startsWith('https://') ? address.replaceAll('{q}', () => encodeURIComponent(words)) : '';
}
