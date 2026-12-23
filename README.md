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
key. Keys are stored in the database, never shown back, never readable with an API token.

Servers of the local network (OpenAI-compatible API, SearXNG) with a certificate signed by a private authority: put the
certificate of this authority (PEM) in the data folder, named `ca.crt`. No restart needed.

Environment variables (prefix `ITADAKI_`), for the process only:

| Variable | Use |
|---|---|
| `ITADAKI_DATA_DIR` | Data folder (default `/data`) |
| `ITADAKI_SECURE_COOKIES` | `true` behind HTTPS, `false` for plain HTTP |

## Deployment
Image `morphe777/itadaki` on Docker Hub (tags `X.Y.Z` and `latest`), runs as UID:GID `1000:1000`, data in `/data`.
Example stack: [`install/docker-compose.yml`](install/docker-compose.yml) and [`install/.env.example`](install/.env.example).
```sh
docker compose pull && docker compose up -d
```

## License
MIT
