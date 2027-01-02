<p align="center">
  <a href="https://itadaki.fr/en/"><img src=".github/images/banner.png" width="100%" alt="Itadaki. What's for dinner? Already sorted."></a>
</p>

<h1 align="center">Itadaki</h1>

<p align="center">
  <a href="https://itadaki.fr/en/"><b>Website</b></a> ·
  <a href="https://itadaki.fr/en/features.html">Features</a> ·
  <a href="https://itadaki.fr/en/compare.html">Compare</a> ·
  <a href="#installation">Installation</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <a href="https://itadaki.fr/en/"><img src="https://img.shields.io/badge/website-itadaki.fr-E8792B" alt="Website: itadaki.fr"></a>
  <a href="https://hub.docker.com/r/morphe777/itadaki"><img src="https://img.shields.io/docker/v/morphe777/itadaki?sort=semver&label=version&color=F0B93A" alt="Latest version"></a>
  <a href="https://hub.docker.com/r/morphe777/itadaki"><img src="https://img.shields.io/docker/pulls/morphe777/itadaki?color=1F6B5C" alt="Docker pulls"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/morphe777/Itadaki?color=8C2F4B" alt="MIT license"></a>
</p>

Itadaki plans the meals of a family: an AI composes the menu of the week from your own recipes and tastes, the shopping
list follows, and a browser extension fills the cart of the store. Free, open source, hosted at home, for one household,
in French or English.

The name comes from *itadakimasu*, said in Japan before a meal. The tour with pictures is on
**[itadaki.fr](https://itadaki.fr/en/)**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/images/week-dark.webp">
  <img src=".github/images/week.webp" width="100%" alt="The menu of a week in Itadaki: ten meals, each with its country and its guests">
</picture>

## Features

### The week, planned in one go
The AI proposes, the code checks, the family decides. Allergies, dislikes, time, effort and appliances are checked dish by
dish, by code. A dish nobody fancies is replaced in one tap.

### Your recipes, and new ones every night
A web page, a photo of a book or the name of a dish is enough to add a recipe. Each one keeps its versions and ratings.

<p align="center">
  <img src=".github/images/recipes.webp" width="49%" alt="The recipes of the family, each with its rating">
  <img src=".github/images/recipe.webp" width="49%" alt="The card of a recipe: ingredients on the left, steps on the right">
</p>

At night, Itadaki looks for well-rated recipes on the internet, from the countries you like, and writes them up ready to cook.

<p align="center">
  <img src=".github/images/discoveries.webp" width="100%" alt="Four discoveries: onion soup, okonomiyaki, kimchi jjigae and gyoza">
</p>

### The shopping, almost without thinking
One line per ingredient, turned into packs with their price. What is still in the cupboard is not bought again. The
invoices of the store then show what a meal really costs.

<p align="center">
  <img src=".github/images/shopping.webp" width="49%" alt="The shopping list, each line with its product and its price">
  <img src=".github/images/analysis.webp" width="49%" alt="The Analysis page: spending by week and by aisle, prices that move">
</p>

### The right screen for the moment
The phone in the store, even without network. The tablet in the kitchen, one large step at a time, with timers. The
computer for everything.

<p align="center">
  <img src=".github/images/phone-list.webp" width="24%" alt="Phone: the shopping list, aisle by aisle">
  <img src=".github/images/tablet.webp" width="74%" alt="Tablet: the dish of the moment and its ingredients">
</p>
<p align="center">
  <img src=".github/images/cook.webp" width="74%" alt="Kitchen mode: one step of a recipe in large, with its timer">
  <img src=".github/images/phone-rate.webp" width="24%" alt="Phone: make again, to improve or never again">
</p>

### Connected stores
| Store | State |
|---|---|
| Carrefour Drive | Cart filled by the extension, invoices read |
| Intermarché, La Fourche | Planned. Today: a link to the search of the store for each product |
| Leclerc | Being considered |

All of them are French for now. Yours is missing? [Help to connect it](CONTRIBUTING.md#connect-a-store).

### Everything it does
Click a theme to open it.

<details>
<summary><b>Three displays, one for each device</b></summary>

- **On the move** (phone): the menu from the meal to come, the list in the store, « + » to keep an idea, the photo of
  a recipe or a product to buy, the recipes, the ratings. A bar at the bottom, under the thumb.
- **Kitchen** (tablet): the dish of the moment in large with its ingredients, « None left » for the next order, the week
  as a table to change together, the list made ready in front of the cupboards, the recipes, the ratings.
- **Full** (computer): everything.
- **Without network**, a phone still opens its menus, lists and recipes; what is ticked or added is sent when the network is
  back.
- The device decides the first time, one button changes it. A display hides pages, never rights.

</details>
<details>
<summary><b>Menu of the week</b></summary>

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

</details>
<details>
<summary><b>Menu engine (AI)</b></summary>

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

</details>
<details>
<summary><b>Recipes</b></summary>

- Ingredients, steps (Markdown), times, effort, country, equipment, tags, photo, notes, description.
- **Import from a web page** or from the **photo** of a book, a magazine, a notebook; recipe written by the AI from a **dish idea**.
- **Versions** of a recipe: dated, rated, compared with the main one, promoted when better.
- AI help: suggest the steps, **review a recipe** against similar ones, estimate the missing times and efforts.
- Thumbnails or table, filters that add up, « Add to my week ».
- Tags that look alike found and merged.

</details>
<details>
<summary><b>Composed plates</b></summary>

- One protein, one starch, one to four vegetables and a sauce, from **components** with quantities per person; about
  40 starter components.
- A plate rated « Make again » is kept with its photo and proposed first; one rated « Never again » does not come back.

</details>
<details>
<summary><b>Discoveries</b></summary>

- **New recipes found on the internet**, complete (quantities, steps, photo), every night until the stock is full, or
  on request.
- Best rated page first, with a lowest rating and number of reviews.
- Favoured countries and keywords, words never to propose, for all searches or for one.
- Never a dish already known, rejected or rated « Never again »; the appliances that were missing are counted.

</details>
<details>
<summary><b>Kitchen and ratings</b></summary>

- **Kitchen mode**: quantities for the guests and the leftovers, one step at a time, screen kept on.
- **Named timers**, several at once, that go on and ring on every page.
- **Meals rated in two taps**: Make again, To improve (and what to change), Never again. « Not cooked » when the meal was
  skipped. An answer can be changed for 7 days: the dish gets its former status back.
- The ratings reach the recipes, the plates and the menu engine.
- **Morning reminder** by notification, on the iPhone too (app added to the Home Screen).

</details>
<details>
<summary><b>Shopping list</b></summary>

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

</details>
<details>
<summary><b>Products and stores</b></summary>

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

</details>
<details>
<summary><b>Cart of the store</b></summary>

- **Chrome extension** that fills the cart of Carrefour Drive with the list, in your own browser and session. You
  check and pay.
- Exact product by its barcode, otherwise another size of it, or a choice among three, kept for the next weeks.
- Never more than the list, even when it is run twice. No password kept, no AI.
- Links to the search of the store for the rest, and for the other stores. What you then add by hand is recognised.
- **Check of the cart** against the list, and **invoices** of the last orders sent to Itadaki: the new ones only.

</details>
<details>
<summary><b>Whole app</b></summary>

- **Search everywhere** (Cmd+K): recipes, components, ideas, weeks, shopping lists.
- Day, night and automatic themes; computer, tablet and phone.
- « What's new » by version, and a notice when the server has a newer one.

</details>
<details>
<summary><b>AI and search providers</b></summary>

- **Any AI provider**: Anthropic, OpenAI, OpenRouter, or any OpenAI-compatible API, local servers included. Each keeps
  its model and its key.
- **Internet search**: Tavily, Brave Search, SearXNG, or Claude's own; all at once, in turn, or one with spares.
- Prompts of the AI can be changed in Administration.

</details>
<details>
<summary><b>API and MCP server</b></summary>

- REST API (`/api`) and **MCP server** (`/mcp`), with a token created in Administration.
- An AI assistant reads the recipes, components, ideas, menus and shopping lists. With a « write » token, it adds and
  updates recipes, components and ideas; it never deletes anything.

</details>

## Installation
You need:
- a machine with **Docker** and Docker Compose, and an **x86-64 processor** (amd64): there is no ARM image;
- an **AI provider**: Anthropic, OpenAI, OpenRouter, or any server with an OpenAI-compatible API, a local one included.
  Itadaki is free; the provider may charge for its use;
- for the discoveries, an **internet search**: the one of Claude, Tavily, Brave Search or SearXNG.

### 1. Start it
```sh
git clone https://github.com/morphe777/Itadaki
cd Itadaki/install && mkdir data
docker compose up -d
docker compose logs itadaki | grep setup_code
```
Open `http://127.0.0.1:4540` on this machine, enter the `setup_code` of the last command, and choose a password.
Without HTTPS, some browsers refuse to log in: set `ITADAKI_SECURE_COOKIES=false`, as in step 2.

The app runs as UID:GID `1000:1000` and stops at once when it cannot write in `data`. If so:
`sudo chown 1000:1000 data`, then start it again.

### 2. Reach it from the other devices
By default, only the machine itself can open Itadaki. Copy the settings, change them, and start it again:
```sh
cp .env.example .env
docker compose up -d
```

| Your case | `ITADAKI_BIND_IP` | `ITADAKI_SECURE_COOKIES` |
|---|---|---|
| HTTPS reverse proxy on the same machine (recommended) | `127.0.0.1` | `true` |
| Plain HTTP on the local network, to try it | `0.0.0.0` | `false` |

Browsers keep three things for HTTPS: the notifications, the use without network, and the screen kept on in the kitchen.

In this file, `ITADAKI_DATA_DIR` is the folder of the host that holds the data (`./data` by default). With Portainer, paste
[`docker-compose.yml`](install/docker-compose.yml), set the same variables, and give this folder as an absolute path.

### 3. Set it up
The app starts in French: « Administration », « Général », « Langue » changes it. Then, in « Administration »:
1. « Artificial intelligence »: a provider, its key, its model.
2. « Internet search »: one or several engines, or nothing with a Claude model, which has its own.
3. « Guests », « Allergies » and « Kitchen equipment »: what the menu must respect.
4. « Typical week »: the meals to plan, the time available, the fixed meals.

Add a few recipes, and « Generate the menu » on the page « Week ».

### 4. Phone and tablet
Open the same address and add it to the Home Screen: Itadaki then looks like an app, and can send the morning reminder.
The phone opens on the display « On the move », the tablet on « Kitchen »; one button changes it.

### 5. Chrome extension
On a computer, with Chrome or Brave, to fill the cart of the store and to get the invoices:
1. In Itadaki, « Administration », « Chrome extension »: download the file, unzip it, keep the folder.
2. In Chrome, `chrome://extensions`: turn on « Developer mode » and leave it on, « Load unpacked », choose the folder.
3. Click its icon: a side panel asks for the address of Itadaki and a token created in « Administration »: « write » to keep
   the products chosen in the store, « read » otherwise.

The panel says when Itadaki holds a newer version, and replaces its own files when you accept. Brave does not allow it: the
panel then says what to do by hand.

### Update
An update changes the base at the first start and there is **no way back**: an older version cannot read a newer base. Back
up first, app stopped:
```sh
docker compose stop && cp -a data data-backup && docker compose pull && docker compose up -d
```
To go back: the former image tag **and** the folder saved with it. The image is `morphe777/itadaki` on
[Docker Hub](https://hub.docker.com/r/morphe777/itadaki), with the tags `X.Y.Z` and `latest`.

### Backup
The whole data folder is needed: the base (`itadaki.db`), the photos and `ca.crt`.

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

## Configuration
Everything is set in the app, page « Administration »: typical week and number of meals per week, guests, engine,
AI providers (Anthropic, OpenAI, OpenRouter or any OpenAI-compatible API) and the model used, internet search providers
(Claude's built-in search, Tavily, Brave Search, SearXNG instances with the JSON format enabled), each with its API
key. Keys are stored in the database as they are, never shown back, never readable with an API token. A key is erased
when its provider gets another address: it is never sent anywhere else.

Servers of the local network (OpenAI-compatible API, SearXNG) with a certificate signed by a private authority: put the
certificate of this authority (PEM) in the data folder, named `ca.crt`. No restart needed.

Environment variables of the process, for an installation without the example stack:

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

## Stack
| Part | Tools |
|---|---|
| Back | Python 3.12, FastAPI, SQLAlchemy + Alembic (SQLite), LangGraph, Anthropic SDK, httpx (OpenAI-compatible APIs), MCP SDK, pywebpush |
| Front | React, Vite, TypeScript, TanStack Router and Query, Tailwind CSS, shadcn/ui (Radix), dnd-kit, flag-icons, Bricolage Grotesque |
| Checks | Ruff, mypy, pytest, Biome, Playwright |

## Contributing
Itadaki is a community project, and help is welcome: a store to connect, a feature to suggest, a bug to report.
**[CONTRIBUTING.md](CONTRIBUTING.md)** says how to run the code, what to check, and how to connect a store.

## License
[MIT](LICENSE)
