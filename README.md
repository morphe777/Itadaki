# Itadaki

Plans the family's weekly menu with an AI menu engine, then builds the shopping list.

## Features
- Week of 14 meal slots, prefilled from a typical week; one engine proposal per free meal, selected in its row or dragged from a carousel of photo cards (mouse, finger or keyboard); « Semaine prête à » card, world tour of the countries and discoveries of the week.
- Menu engine (LangGraph): the AI composes the week from a prepared list (recipes, composed plates, discoveries in stock), code checks the rules (allergies, equipment, times, duplicates, plus adjustable wishes on starches, proteins, season and repetition), an AI nutritionist and an AI red team review it, and only the criticised meals change, a bounded number of times. Profile of a meal (set in Administration, with its instruction for the AI), fixed meals by season, one meal proposed again with an instruction.
- Time, effort and leftovers of each meal in the typical week: an ordinary evening gets a quick dish, a quiet one an elaborate dish or a discovery. The AI estimates the missing times and efforts once.
- « The engine notes »: the rules are checked again after every change, without AI; the AI reads the menu again on request. One button puts the dishes of the week on the days that suit them best, without AI.
- Discovery engine: complete recipes (quantities, steps, photo) found on the internet, best rated page first, stocked every night or on request, never a dish already known or rejected.
- Composed plates: one protein, one starch, one to four vegetables and a sauce, with starter components. A plate rated « Make again » is kept, with its photo, and proposed first.
- Shopping list computed from the placed meals, scaled to the number of guests: one line per ingredient (quantities summed, unit spellings merged), grouped by store category.
- Products: invoices of Carrefour Drive (PDF) imported, scores and composition from Open Food Facts, dated prices in several stores, ingredients linked to products by the AI or by hand, packs and cost of the list in one or two orders, audit of the products by the AI.
- Extension for Chrome that fills the cart of Carrefour Drive with the shopping list, in the browser and the session of the user, who pays: exact product by its barcode, otherwise another size or a choice among three.
- Recipes (country, equipment, preparation and cooking times, photo, versions), imported from a web page, dish ideas and plate components.
- Kitchen mode: quantities for the guests, one step at a time, timers, screen kept on.
- Meals rated in two taps (Failed, To improve, Make again); the ratings reach the recipes and the menu engine. Morning reminder by Web Push (app added to the iPhone Home Screen).
- Search everywhere (Cmd+K), printed menu in A5 on half an A4 sheet, day and night themes, French or English interface.
- REST API (`/api`) and an MCP server (`/mcp`, Bearer token created in Administration): read everything, add and update recipes, plate components and dish ideas with a « write » token; nothing is deleted through it.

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
with the one of Itadaki, and replaces its own files when the user accepts. Raise `version` in its manifest at each change.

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
