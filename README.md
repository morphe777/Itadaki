# Itadaki

Itadaki plans the meals of a family: an AI composes the menu of the week from your own recipes and tastes, the shopping
list follows, and a browser extension fills the cart of the store. Self-hosted, for one household, in French or English.

**Contents**: [Features](#features) · [Stack](#stack) · [Chrome extension](#chrome-extension) · [Development](#development) ·
[Configuration](#configuration) · [Access](#access) · [Deployment](#deployment)

## Features

### Three displays, one for each device
- **On the move** (phone): the menu from the meal to come, the list in the store, « + » to keep an idea, the photo of
  a recipe or a product to buy, the recipes, the ratings. A bar at the bottom, under the thumb.
- **Kitchen** (tablet): the dish of the moment in large with its ingredients, « None left » for the next order, the week
  as a table to change together, the list made ready in front of the cupboards, the recipes, the ratings.
- **Full** (computer): everything.
- **Without network**, a phone still opens its menus, lists and recipes; what is ticked or added is sent when the network is
  back.
- The device decides the first time, one button changes it. A display hides pages, never rights.

### Menu of the week
- **Week** of up to 14 meals, starting on the day of your choice, prefilled from a **typical week**: meals covered,
  guests, most time and effort, leftovers, profile, fixed meals (all year or for some seasons).
- **One proposal per free meal**: select it, reject it, or take another dish, at once without AI or with a wish
  (« lighter »).
- **On a small screen**, the proposals are sorted one after the other with a swipe.
- Dishes moved by **drag and drop** (mouse, finger, keyboard), put back in « To place », or swapped.
- **Best days**: one button puts the dishes on the days that suit them best, without AI, and can be undone.
- Number of guests per meal or for the whole week, **leftovers** to cook on purpose, **lunches taken to work** cooked with
  the dinner before, meals outside tracking, events.
- A fixed meal freed for one week, « Clear the menu », « Load the typical week ».
- Side cards: progress of the week, **world tour** of the countries, discoveries, remarks on the menu.
- **Printed menu**, A5 on half an A4 sheet.

### Menu engine (AI)
- The AI chooses in a list prepared by the app: known recipes, composed plates, discoveries in stock.
- **Rules checked by code**, never broken: allergies and dislikes, missing appliances, time and effort of the meal,
  duplicates, dishes rated « Never again ».
- **Adjustable wishes**: same starch or protein at most N times a week, no starch twice in a row, food in season,
  weeks before a dish comes back, share of composed plates, number of discoveries, budget, calories.
- An AI nutritionist and an AI red team review the menu; only the criticised meals change, a limited number of times.
- **Profiles** of a meal (sport, treat, light, or your own), each with its instruction for the AI.
- « **The engine notes** »: remarks computed again after every change, without AI; the AI reads the menu again on
  request.
- Progress shown step by step, cancelled at any time.

### Recipes
- Ingredients, steps (Markdown), times, effort, country, equipment, tags, photo, notes, description.
- **Import from a web page** or from the **photo** of a book, a magazine, a notebook; recipe written by the AI from a **dish idea**.
- **Versions** of a recipe: dated, rated, compared with the main one, promoted when better.
- AI help: suggest the steps, **review a recipe** against similar ones, estimate the missing times and efforts.
- Thumbnails or table, filters that add up, « Add to my week ».
- Tags that look alike found and merged.

### Composed plates
- One protein, one starch, one to four vegetables and a sauce, from **components** with quantities per person; about
  40 starter components.
- A plate rated « Make again » is kept with its photo and proposed first; one rated « Never again » does not come back.

### Discoveries
- **New recipes found on the internet**, complete (quantities, steps, photo), every night until the stock is full, or
  on request.
- Best rated page first, with a lowest rating and number of reviews.
- Favoured countries and keywords, words never to propose, for all searches or for one.
- Never a dish already known, rejected or rated « Never again »; the appliances that were missing are counted.

### Kitchen and ratings
- **Kitchen mode**: quantities for the guests and the leftovers, one step at a time, screen kept on.
- **Named timers**, several at once, that go on and ring on every page.
- **Meals rated in two taps**: Make again, To improve (and what to change), Never again. « Not cooked » when the meal was
  skipped. An answer can be changed for 7 days: the dish gets its former status back.
- The ratings reach the recipes, the plates and the menu engine.
- **Morning reminder** by notification, on the iPhone too (app added to the Home Screen).

### Shopping list
- Computed from the menu, scaled to the guests and the leftovers: **one line per ingredient**, units merged, grouped
  by aisle.
- **Kept**: a line corrected or deleted by hand stays so when the list is updated after a change of the menu.
- Habits, consumables, and one field to add anything: one of your products, by packs, or free text.
- **What lasts for weeks** (rice, oil, spices) is not bought for each recipe: the invoices say when it runs out, and
  the list asks « Is there any left? » only when they cannot tell. What is already in the cupboard, or bought elsewhere,
  is said once for several ingredients.
- **Search and filters**: lines without product, questions to answer, what is still at home.
- **To buy again**: what no recipe uses (toilet paper, washing powder) is proposed when the invoices say it runs out.
  Products that meet the same need count together, whatever the brand; the frequency can be written by hand.
- **In the store**: lines ticked aisle by aisle; « Order received » ticks everything, then what is missing is unticked.
- **In products**: packs to buy, cost, one or two orders when the second one is worth it.

### Products and stores
- **Invoices** of Carrefour Drive (PDF) imported: products and dated prices.
- **Analysis** of these invoices: each week or month against the average, aisles, **cost of a meal** for one person, prices
  that move, the same need for less, quality of the cart, and what each retrieval of invoices brought.
- Health and environment scores, composition and photo from **Open Food Facts** and its sister bases.
- Several **stores** per product, each with its link and the history of its prices.
- Ingredients linked to products by the AI or by hand; a choice made by hand always wins.
- **Audit** by the AI: what the composition shows, and better products in your stores.
- **Approve or reject** several products at once.
- **Review** by the AI of the name, brand, aisle and pack of the products, against what the internet says: on
  demand or some each night, twice each, with a history. Corrections are accepted one by one.

### Cart of the store
- **Chrome extension** that fills the cart of Carrefour Drive with the list, in your own browser and session. You
  check and pay.
- Exact product by its barcode, otherwise another size of it, or a choice among three, kept for the next weeks.
- Never more than the list, even when it is run twice. No password kept, no AI.
- Links to the search of the store for the rest, and for the other stores. What you then add by hand is recognised.
- **Check of the cart** against the list, and **invoices** of the last orders sent to Itadaki: the new ones only.

### Whole app
- **Search everywhere** (Cmd+K): recipes, components, ideas, weeks, shopping lists.
- Day, night and automatic themes; computer, tablet and phone.
- « What's new » by version, and a notice when the server has a newer one.

### AI and search providers
- **Any AI provider**: Anthropic, OpenAI, OpenRouter, or any OpenAI-compatible API, local servers included. Each keeps
  its model and its key.
- **Internet search**: Tavily, Brave Search, SearXNG, or Claude's own; all at once, in turn, or one with spares.
- Prompts of the AI can be changed in Administration.

### API and MCP server
- REST API (`/api`) and **MCP server** (`/mcp`), with a token created in Administration.
- An AI assistant reads the recipes, components, ideas, menus and shopping lists. With a « write » token, it adds and
  updates recipes, components and ideas; it never deletes anything.

## Stack
| Part | Tools |
|---|---|
| Back | Python 3.12, FastAPI, SQLAlchemy + Alembic (SQLite), LangGraph, Anthropic SDK, httpx (OpenAI-compatible APIs), MCP SDK, pywebpush |
| Front | React, Vite, TypeScript, TanStack Router and Query, Tailwind CSS, shadcn/ui (Radix), dnd-kit, flag-icons, Bricolage Grotesque |
| Checks | Ruff, mypy, pytest, Biome, Playwright |

## Chrome extension
Downloaded from Itadaki, Administration, « Chrome extension » (`/api/extension.zip`). Unzip it, then in Chrome:
`chrome://extensions`, « Developer mode » (to be left on), « Load unpacked », and choose the folder. A click on its icon
opens a side panel, which asks for the address of Itadaki and a token created in Administration: « write » to keep the
products chosen in the store, « read » otherwise.

Its files are in `extension/`: plain JavaScript, no build, copied as they are into the image. The panel compares its version
with the one of Itadaki, and replaces its own files when the user accepts. Brave does not allow it: the panel then says what
to do by hand. Raise `version` in its manifest at each change.

A store whose cart can be filled is described in `extension/stores.js`. The others only get links to their search.

## Development
```sh
uv sync
cd web && pnpm install && pnpm build && cd ..
# API on port 4540, fake LLM (no API key needed), data in ./data/dev
ITADAKI_DATA_DIR=data/dev ITADAKI_SECURE_COOKIES=false ITADAKI_FAKE_LLM=true ITADAKI_WEB_DIR=web/dist \
  uv run itadaki serve --host 127.0.0.1 --port 4540
# Front with hot reload on port 4541 (proxies /api and /mcp to 4540)
cd web && pnpm dev
```
First launch: the one-time code to create the password is written in the server logs.

Import a dataset (recipes, ideas, components, settings) from a JSON file: `uv run itadaki import file.json`. It completes the base and never overwrites it.

## Checks
```sh
uv run ruff check src tests && uv run ruff format --check src tests && uv run mypy && uv run pytest
cd web && pnpm lint && pnpm typecheck && pnpm build && pnpm test:e2e
```

## Configuration
Everything is set in the app, page « Administration »: typical week and number of meals per week, guests, engine,
AI providers (Anthropic, OpenAI, OpenRouter or any OpenAI-compatible API) and the model used, internet search providers
(Claude's built-in search, Tavily, Brave Search, SearXNG instances with the JSON format enabled), each with its API
key. Keys are stored in the database as they are, never shown back, never readable with an API token. A key is erased
when its provider gets another address: it is never sent anywhere else.

Servers of the local network (OpenAI-compatible API, SearXNG) with a certificate signed by a private authority: put the
certificate of this authority (PEM) in the data folder, named `ca.crt`. No restart needed.

Environment variables (prefix `ITADAKI_`), for the process only:

| Variable | Use |
|---|---|
| `ITADAKI_DATA_DIR` | Data folder (default `/data`) |
| `ITADAKI_SECURE_COOKIES` | `true` behind HTTPS, `false` for plain HTTP |

## Access
- One password, for one household. Five wrong ones in a row: a minute of rest, for everybody. Administration,
  « Password », changes it, which logs the other devices out. A session lasts 30 days.
- API tokens: « read » sees the content; « write » also adds, changes and deletes recipes, products, menus and shopping
  lists, and can start AI calls that you pay for. No token changes the settings, or reaches the keys, the
  password or the other tokens.
- Put it behind an HTTPS reverse proxy, preferably not open to the internet.

## Deployment
Image `morphe777/itadaki` on Docker Hub (tags `X.Y.Z` and `latest`), runs as UID:GID `1000:1000`, data in `/data`.
Example stack: [`install/docker-compose.yml`](install/docker-compose.yml) and [`install/.env.example`](install/.env.example).
```sh
docker compose pull && docker compose up -d
```

### Backup and update
The whole data folder is needed: the base (`itadaki.db`), the photos and `ca.crt`. An update changes the base at the first
start and there is **no way back**: an older version cannot read a newer base. Back up first, app stopped:
```sh
docker compose stop && cp -a data data-backup && docker compose pull && docker compose up -d
```
To go back: the former image tag **and** the folder saved with it.

App running, never copy `itadaki.db` alone (its last changes are in another file). Ask SQLite for a copy, then take it with
the photos (remove the former `backup.db` first):
```sh
docker compose exec itadaki python -c "import sqlite3; sqlite3.connect('/data/itadaki.db').execute(\"VACUUM INTO '/data/backup.db'\")"
```
A backup holds the API keys: keep it as private as the app.

### Lost password
Needs access to the host. Removes the password and the sessions, nothing else; the code to create a new one is then written
in the logs:
```sh
docker compose stop
docker compose run --rm --entrypoint python itadaki -c "import sqlite3; c = sqlite3.connect('/data/itadaki.db'); c.execute(\"DELETE FROM settings WHERE key = 'admin_password'\"); c.execute('DELETE FROM ui_sessions'); c.commit()"
docker compose up -d && docker compose logs itadaki | grep setup_code
```

## License
MIT
