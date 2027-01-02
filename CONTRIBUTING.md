# Contributing to Itadaki

Thank you for being here. Itadaki is a community project: every store connected, every idea and every bug reported makes it
useful to one more family. See it in pictures on [itadaki.fr](https://itadaki.fr/en/).

**Contents**: [Where help counts most](#where-help-counts-most) · [Run the code](#run-the-code) ·
[Find your way](#find-your-way) · [Rules of the code](#rules-of-the-code) · [Connect a store](#connect-a-store) ·
[Suggest a feature](#suggest-a-feature) · [Send your change](#send-your-change)

## Where help counts most
| You want to | Start here |
|---|---|
| Connect a store: its cart, its invoices, or only one of them | [Connect a store](#connect-a-store) |
| Suggest a feature | An [issue](https://github.com/morphe777/Itadaki/issues), before any code |
| Report a bug | An [issue](https://github.com/morphe777/Itadaki/issues): what you did, what you expected, what happened, the version (at the bottom of every page) |
| Fix a bug, a text, a translation | A pull request, directly |

Issues are read in English and in French.

**Never publish personal data**, in an issue or in the code: no real invoice, no name, address or loyalty number, no API key,
no token. Look at your screenshots and logs before you send them.

## Run the code
**No AI key is needed.** With `ITADAKI_FAKE_LLM=true`, a fake AI answers in place of the real one: every page works, and
nothing is paid.

You need [uv](https://docs.astral.sh/uv/) (it brings Python 3.12), Node 24 or newer, and pnpm 12.

```sh
git clone https://github.com/morphe777/Itadaki && cd Itadaki
uv sync
cd web && pnpm install && pnpm build && cd ..
# A few made-up recipes to start with (optional)
ITADAKI_DATA_DIR=data/dev uv run itadaki import tests/fixtures/e2e-seed.json
# API on port 4540, fake AI, data in ./data/dev
ITADAKI_DATA_DIR=data/dev ITADAKI_SECURE_COOKIES=false ITADAKI_FAKE_LLM=true ITADAKI_WEB_DIR=web/dist \
  uv run itadaki serve --host 127.0.0.1 --port 4540
```
Open `http://127.0.0.1:4540`. The one-time code to create the password is written in the logs of the server, after
`setup_code`. The app starts in French: « Administration », « Général », « Langue » changes it.

To work on the front, leave the API running and start the hot reload in another terminal, on port 4541:
```sh
cd web && pnpm dev
```

`itadaki import file.json` brings in recipes, ideas, components and settings. It completes the base and never overwrites it.

Leave `core.hooksPath` alone: the hook in `.githooks/` belongs to the maintainer, and refuses every push without their
private list.

### Checks
```sh
uv run ruff check src tests && uv run ruff format --check src tests && uv run mypy && uv run pytest
cd web && pnpm lint && pnpm typecheck && pnpm build && pnpm test:e2e
```
The end-to-end tests need a browser, once: `pnpm exec playwright install --with-deps chromium`. They start their own
server, with a throwaway base and the fake AI. To run only one file: `pnpm test:e2e extension`.

## Find your way
| Folder | What is in it |
|---|---|
| `src/itadaki/domain/` | The rules of the app, without base, network or AI: menu, shopping list, units, invoices |
| `src/itadaki/engine/` | What calls an AI or an internet search: menus, discoveries, products. `fake.py` is the AI of the tests |
| `src/itadaki/api/` | The REST API. The front and the MCP server only go through it |
| `src/itadaki/migrations/` | Changes of the base (Alembic) |
| `web/src/` | The front (React). Every text is in `i18n/en.json` and `i18n/fr.json` |
| `web/e2e/` | End-to-end tests (Playwright) |
| `extension/` | The Chrome extension: plain JavaScript, no build, copied as it is into the image |
| `tests/` | Tests of the back (pytest) |

Comments and names of tests hold IDs such as `R-CART-01`: each one is a rule of the app. Search for an ID to find the code
and the tests of a rule. Yours is new? Name the test after what it checks, the ID will be given during the review.

## Rules of the code
1. **Simple.** A rule one can remember, without special cases.
2. **Code first, AI last.** What can be computed is computed. An AI is called only for what code cannot do.
3. **No AI provider is required.** Nothing may work with a single one only.
4. **Every rule has a test, every bug fixed too**: first a test that fails, then the fix. The tests never call a real AI, and do
   not depend on the day they run.
5. **No text in the code of the front**: each label goes in both `en.json` and `fr.json`, and for the
   extension in both files of `extension/_locales/`. In French, the app says « vous ».
6. **English** for the code, the comments and the commits.
7. **Invented data only** in the tests and the examples.

Help from an AI to write the code is welcome. You have read it, run it, and can explain it.

## Connect a store
A connected store has two parts. Each one is useful alone, and can be its own pull request:
- its **cart**, filled by the extension;
- its **invoices**, read by the server.

Carrefour Drive is the example to follow for both. Say in an issue which store you are working on, so that nobody does it
twice.

### What never changes
- The extension works in the browser of the user, in their own session. It never asks for a password, and never pays.
- A page that checks for robots is left to the user. It is never worked around.
- Only the exact product is touched: the one whose page address holds the right barcode. Nothing else is put in the cart in its
  place without the user.
- Never more than the list, even when it is run twice.

### The cart
First look at the address of a product on the website: does it hold the **barcode** (8 to 14 digits)? The extension relies on
it. Without it, open an issue before you write any code: another way has to be found together.

1. **`extension/stores.js`**: add an entry to `SHOPS`, under the domain of the store.

   | Field | What it is |
   |---|---|
   | `origin` | Address of the website |
   | `cart` | Path of the page of the cart |
   | `search` | Path of the search, `{q}` in place of the words |
   | `page.link`, `page.ean` | Links to a product (CSS), and where the barcode is in their address (regular expression) |
   | `page.name`, `brand`, `size`, `price` | What a product shows in a list of results (CSS) |
   | `page.bought`, `page.seller` | The mark of a product already bought, and of one sold by someone else (CSS) |
   | `orders`, `page.order`, `page.invoice` | For the invoices: page of the orders, then paths of an order and of the page that makes an invoice |

2. **`extension/manifest.json`**: add the address to `host_permissions`, and raise `version`. Without a new version, the
   extensions already installed do not update themselves.
3. **`extension/page.js`**: it runs inside the page of the store, and knows the buttons by their words (« Acheter »,
   « Ajouter », « Diminuer »), as well as an empty cart or a product out of stock. If your store says it otherwise, add its
   words without changing what works for the others.
4. **`default_stores()` in `src/itadaki/domain/config.py`**: add the store if it is missing. Its `domain` must be the key used in
   `SHOPS`. This is for new installations; the others add it in « Administration ».
5. **`web/e2e/extension.spec.ts`**: the tests run the real extension against a made-up store. Add yours, with invented products,
   and cover at least: a product found, one that is not sold, and a second run that does not double the cart.

Then try it for real: in Chrome, `chrome://extensions`, « Developer mode », « Load unpacked », and choose the folder
`extension/`. When something fails, the settings of the panel give a diagnostic to copy.

### The invoices
An invoice is taken whole or refused: the lines read must add up to the total printed on it. No AI reads it.

1. **`src/itadaki/domain/invoice.py`**: `parse` reads the text of a Carrefour Drive PDF. Write the one of your store. It gives back
   the same `Invoice` (number, day, amount paid, lines), and raises `InvoiceError`, with the reason `format` when the file is
   not one of its invoices, or `total` when the lines do not add up.
2. **`read_invoice` in `src/itadaki/products.py`**: it only knows the Carrefour reader today. The first new store makes it choose the
   reader from the store, which `POST /api/invoices?store=…` already receives.
3. **`SECTIONS`** in the same file: the aisles as the invoice names them, and the ones of Itadaki.
4. **The messages**: a few texts of `en.json` and `fr.json` name Carrefour Drive. Make them fit your store too.
5. **Tests**: `tests/invoice_pdf.py` draws a made-up PDF, `tests/test_products.py` reads it (`test_R_INV_01_…`). Do the same with the
   layout of your store and invented articles. Cover a product not delivered, one sold by weight, and a total that is wrong.

Your own invoices are for trying on your machine. They never go in a commit, not even for a moment: Git keeps them.

## Suggest a feature
Open an issue before you write the code, and say:
1. **The need**: the situation at home, on a real evening.
2. **Today**: what you do without it.
3. **The idea**: what the app would do, in a few lines. A drawing helps.

Itadaki stays simple, for one household: some good ideas will not fit. It is better to know it before the work.

## Send your change
1. Fork the repository, and start a branch from `main`.
2. One subject per pull request. Small ones are read sooner.
3. Run the [checks](#checks).
4. Say what changes for the user and how you tried it. Add a screenshot when the interface changes.
5. Leave the version of the app and `CHANGELOG.md`: they are written at the release. Only the version of the extension is
   yours to raise.

By sending a change, you agree that it is published under the [MIT license](LICENSE) of the project.
