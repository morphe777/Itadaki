# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions: `X.Y.Z`, each from 0 to 9.

## [1.0.8] - 2026-12-31
### Fixed
- An invoice with the same article on two lines (two packs of the same weight and price) was refused: the second line was taken for a repeat. Get the invoices again, or import the file in Analysis: it is now read.

## [1.0.7] - 2026-12-31
**Extension for Chrome: version 0.4.0**, to be updated from its panel, or downloaded again from Administration.

### Added
- Analysis in three tabs, over 3 months, a year or everything, by whole weeks:
  - Spending: each week or month against the average, the aisles, the cost of a meal for one person and how it changes. An aisle or a week opens its products.
  - Products: the prices that move, the same need for less (from your own invoices, never with a lower Nutri-Score), and the quality of the cart.
  - Invoices: all of them, with the date they were received, and what each retrieval brought: added, already known, refused and why.
- Rate the meals: an answer can be changed for 7 days, in « Already rated ». The dish then gets back the status it had before. When a dish was eaten twice, the last meal decides.
- Kitchen display:
  - Week: a tap on a meal, even a free one, changes it: another dish, a recipe, a swap, the guests, a meal elsewhere. This week and the next one.
  - Week: a dish asked to the AI for one meal, with a wish (« lighter »). One request = paid calls to the AI. The dish found waits for a yes.
  - Shopping: the list made ready in front of the cupboards, aisle by aisle: « I have some », « Is there any left? », quantity, removal, products to add, habits, what is to be bought again.
- Kitchen mode: a named timer for each step that lasts, several at once. They go on, are seen and ring on every page, and the screen stays on meanwhile. The quantities follow the number of people, for this time only.
- Steps of a recipe in Markdown: bold, lists, titles that cut the recipe in parts.
- The same « i » on Week, Shopping, Products, Analysis and Recipes: how the page works, in a few steps.
- API: `GET /api/ratings`; the retrievals of invoices in `GET /api/analysis`.

### Changed
- The card of a recipe holds on one page: ingredients on the left, steps on the right, versions compared in their own window.
- Extension: three steps (to add, to settle, in the cart), one place for the messages, a page for the invoices. The invoices already known are no longer downloaded again.
- « Rate the meals »: one line for each meal, what each answer does is said, and nothing moves while rating. « Never again » replaces « Failed » everywhere, « Not cooked » replaces « Not made ».
- « Import invoices » is now in Analysis, no longer in Products.
- In the kitchen display, a tap on a meal of the week opens what can be done with it; the recipe is one tap further.

### Fixed
- Extension: the photo of a proposed product could be a badge of the store.
- A refused invoice says which one and why.
- « To buy again » follows the preferred product of a group.

## [1.0.6] - 2026-12-30
### Added
- Three displays, chosen for each device: « On the move » (phone), « Kitchen » (tablet) and « Full » (computer). The first time, the device decides; the round button at the top right, or the menu of « Full », changes it. A display hides pages, never rights: the address of a page always opens it.
- « On the move »: a bar at the bottom of the screen, under the thumb.
  - Week: the meal to come first, then the days. One tap to change the guests, swap two meals, take another dish, choose a recipe, or say that something else is eaten. The proposals of the next week are sorted with the thumb.
  - Shopping in the store: what is left to buy, aisle by aisle, in large lines to tick. « Order received » ticks everything; what is missing is unticked, and is all that is left to buy.
  - « + »: a dish idea with its photo, the photo of a recipe, the link of a recipe, a product for the next order.
  - Without network, the menus, the lists and the recipes read before still open. What is ticked or added is kept on the phone and sent when the network is back.
- A recipe read on a photo (book, magazine, notebook) by the AI: one call for each photo. When it cannot be read, the photo stays in the ideas. The chosen model must be able to read pictures.
- « Kitchen »: the dish of the moment in large with its ingredients, the week as a table, the recipes to be read. « None left », next to an ingredient, puts it on the next order.
- API: `going_on`, `today` and `meal` in `GET /api/weeks/current`; `bought` on a line of the shopping list; `PUT /api/weeks/{week}/shopping/bought`; `POST /api/shopping/next`; `POST /api/ideas/photo`.

### Changed
- Extension for Chrome, version 0.3.1.
- A line of the shopping list ticked as bought is marked on « Full » too. It comes back to be bought when the menu asks for more.

### Fixed
- Extension: « Get the invoices » opened a page that the store has removed. The orders are now read at their new address.
- Kitchen showed the week to plan instead of the week being eaten, from the day after the start of the week.
- On touch screens, the usual buttons were 39 px high instead of 44, and those of « Rate the meals » were cut.

## [1.0.5] - 2026-12-29
### Added
- Week, on a phone: « Sort » shows the proposals one after the other, full screen. Right = select, left = reject, up = another dish; the same three buttons are under the card, the last choice can be undone, and the shopping list is one tap away at the end.
- Products are checked against the internet: name, brand, aisle, and above all the pack size. Each check is kept on the card of the product, with its pages.
  - A card is checked once, again 4 weeks later, then never unless it changes. The approved products are checked too.
  - On demand in Products, « Review », or some cards each night when a number is set in Administration, « Shopping » (off by default, one call to the AI for 10 cards). Nothing changes without agreement.
- Equivalent products: toothpastes of three brands count together to tell how often toothpaste is bought. The AI makes the groups, the card of a product changes them.
  - « This very product »: its own frequency, and never replaced by another one without asking.
  - « Bought every … days »: a number written by hand always wins over the invoices.
- Extension for Chrome, version 0.3.0:
  - « Check the cart »: the cart of the store is compared with the list. What is missing, in another number or not on the list is said, and a product can be attached to its line.
  - A product put in the cart by hand, after a click on the name of a line, is recognised and kept for the next weeks.
  - « Get the invoices »: those of the last orders are sent to Itadaki.
  - Each product proposed instead of another has a link to its page.
- API: `PUT /api/weeks/{week}/shopping/products/{product}`; `group`, `alone` and `every` in `PUT /api/products/{product}`; `checks` in the products; `product_id` may be left out in `POST /api/weeks/{week}/shopping/choice`.

### Changed
- Shopping list: one field, « Add a product », instead of the notepad and of the window. It finds my products, adds them by packs, or adds the text as it is.
- « Some is left » holds as long as one purchase usually lasts. When that is not known: 1 week for fresh food, 3 for groceries, 4 for hygiene and cleaning, instead of 4 weeks for everything.
- « To buy again » proposes one product for each need, the last one bought.

### Fixed
- A wrong pack size could order far too many packs (8 bags of fries). A product more than 4 times dearer by the kilo than the others of its ingredient now counts for one pack, « pack size to check », until its card has been checked.
- Extension: a product wanted in several packs could end up with fewer in the cart, though the panel said they were all there. The number is now read again on a fresh page, raised once more if the store did not keep it, and what is really in the cart is said.

## [1.0.4] - 2026-12-29
### Added
- Shopping list: search (item, product, brand, aisle) and filter: without product, « Is there any left? », still at home. The counts above the list lead to their lines.
- Shopping list: « Add a product », chosen among mine, the approved ones only or those still to judge too. A quantity without unit is a number of packs.
- What is already at home, or never bought here: Products, « Ingredients », column « Purchase », for several ingredients at once or in the window of one of them.
  - « Some is at home »: not bought for 4 weeks, then the list asks. An ingredient without product is followed too.
  - « Do not buy » (tap water, pepper bought elsewhere): also next to the question of the list. It replaces the box « Never bought ».
- Products: tick several of them to approve or reject them at once, or to judge them again.
- Ingredients: filters « Last for weeks », « At home », « Not bought ».
- Recipes, « Components »: search (name, category, tag, ingredient).
- API: `afresh` in `POST /api/weeks/{week}/shopping`, `PUT /api/ingredients/home`, `home` in `PUT /api/ingredients`, `PUT /api/products/status`.

### Changed
- Shopping list: « Update the list » no longer loses anything. A line corrected or deleted by hand stays so, until the menu asks for another quantity of it. « Start over » makes the lines of the menu again.
- A ticked habit or consumable goes on the list at once, and leaves it when unticked.
- Searching the ingredients and the known plates ignores accents and the order of the words, like the products.

### Fixed
- Shopping list: the category stayed empty until it was chosen by hand. It is now the aisle of the product.
- Discoveries: a search that ended while the page was being read could show as done without its recipes.
- On a phone, the names of the shopping list were crushed, and the tabs of the recipes were wider than the screen.

## [1.0.3] - 2026-12-29
### Added
- Page « Analysis », from the invoices already imported: what is spent by order or by month, the average order, the aisles, and for each product what it costs and how its price changed. 3 months, 12 months or everything.
  - Price change: the same products at their last price rather than at their first one.
  - Weighed products are compared by the kilo. Invoices imported before this version have to be imported again to give the weights: nothing else changes.
- Shopping list: card « To buy again », with the products no recipe uses (toilet paper, washing powder, yogurts) that run out before the end of the week, at the rhythm of the invoices. One click adds the product to the list, or says that some is left for 4 weeks. A product not bought for 4 weeks after it ran out is no longer proposed.
- Lunch taken to work: a number of people on a lunch, in the typical week or for one week, even when nobody eats at home. It is cooked with the dinner of the day before: quantities, shopping, kitchen and engine follow, and the lunch says what is in the box, on the printed menu too.
- API: `GET /api/analysis`, `PUT /api/weeks/{week}/shopping/restock/{product}`, `lunchboxes` on a meal.

### Fixed
- The menu bar was wider than the screen on a phone when meals were waiting for their rating.

## [1.0.2] - 2026-12-28
### Added
- Shopping list: what lasts for weeks (rice, oil, spices, tins) is no longer bought each time a recipe takes a spoon of it.
  - The invoices give the rhythm, from three purchases: « Still at home » until the last one runs out, then « To buy again ».
  - « Is there any left? » is asked only when they cannot tell: too few purchases, or more than half a pack needed. Without an answer it is bought, as before. An answer also holds for the four next weeks.
  - What is still at home leaves the cost and the cart of the extension, which needs no update. One click buys it anyway.
  - It is about the lines of the menu, and what is not in a fresh aisle. « Lasts for weeks », in the window of an ingredient, decides otherwise.
- API: `PUT /api/weeks/{week}/shopping/items/{item}/stock`, and `stock` on each line of the list in products.

### Fixed
- Administration: a link to a section (« By hand » in the extension, the links of the footer) stops on it. The blocks that came later pushed it out of sight.

## [1.0.1] - 2026-12-28
### Added
- Rate the meals: « Not made », under the three ratings. The meal is no longer asked, nor in the morning reminder. Its recipe keeps its status and does not count as served recently. « Undo » takes it back.
- Extension for Chrome, version 0.2.4: a browser that cannot update it in one click (Brave) gets the three steps to do by hand, with a button to restart it. The same steps show when the update fails.

### Changed
- Administration, « Tokens »: a token is created in a window, with a button under the table, like the AI providers.
- French interface: the familiar form (« tu ») is gone from the last texts that had it.
- README: every feature, listed by category.

## [1.0.0] - 2026-12-28
First complete version: the menu of the week composed by the AI, its shopping list, and the cart of Carrefour Drive filled from it. Same behaviour as 0.9.4, no change of the base.

## [0.9.4] - 2026-12-28
Security and maintenance, after a review of the whole code. No change of the base.

### Added
- Administration, « Password »: change the password, see how many other devices are logged in, log them out. A new password logs them out too.
- README: backup and update, lost password, what each token may do.

### Changed
- **API**: a « write » token can no longer change the settings (`PUT /api/config`): only a logged-in browser can.
- The key of an AI or search provider is erased when this provider gets another address or kind: paste it again.
- Extension for Chrome, version 0.2.3: same behaviour, code checked like the rest.
- Newer base images and Vite: known vulnerabilities fixed.

### Fixed
- Login: after five wrong passwords, a minute of rest. Attempts were unlimited.
- A request that is too big is refused while it arrives. It was read whole into memory, even without a login.
- Pages and pictures read from the internet: the address checked is the one used. A site could pass the check, then send Itadaki to the local network.
- Opening the same new week twice at once no longer fails.
- The list of units and the description of the API need a login, like the rest.
- Every answer tells the browser what a page may load, and that it cannot be shown inside another site.
- Sessions that are over are deleted at the next login.
- Claude Opus 5.6, Sonnet 5.6 and Fable 5 used directly: when the model declines, the call falls back to another one, as with the other recent models.

## [0.9.3] - 2026-12-28
### Added
- Extension for Chrome, version 0.2.2: it fills the cart of Carrefour Drive with the shopping list of a week, in your own browser and session. You check the cart and pay. No password kept, no AI.
  - The exact product first, by its barcode, in the number of packs of the list. Never more when it is run twice.
  - A product not sold as such: another size of the same product is taken, with the packs counted again. Otherwise you choose among three, those already bought first.
  - With a « write » token, what was taken instead is kept for the next weeks. A « read » token is enough for the rest.
  - What is left to do has a link to the search of the store. The other stores of Administration have these links too; only the cart of Carrefour can be filled for now.
  - Downloaded from Administration, « Chrome extension », and loaded once in Chrome. It then says when Itadaki holds a newer version, and installs it in one click.

### Fixed
- Shopping list: stock (« 37.5 cl of vegetable stock ») was counted as its weight in cubes, 4 boxes instead of 1. One litre now counts for 20 g of cubes or powder.
- Invoices: importing one while something else was being saved froze the app for 5 seconds, then failed.

## [0.9.2] - 2026-12-23
### Added
- Products, new tab « Review »: the AI reads the products still to be judged and proposes corrections of the name, the brand, the aisle and the pack, before and after, with the reason. You accept them one by one or all at once, or refuse. Nothing changes without you, and an approved product is never read.

### Changed
- Products: the aisle is chosen in the list of Administration, « Shopping », no longer typed. An aisle written another way (case, accents, plural) is recognised; one that is not in the list shows as « To classify », and comes back if it is added to the list.

### Fixed
- Invoices: an article missing at the shop took the aisle of another product. The aisles already wrong are emptied, except on approved products.
- Invoices: when the name of a product began above its line, its beginning was added to the name of the product before.

## [0.9.1] - 2026-12-23
### Added
- Administration, « Stores »: what may be missing before one more pack is bought (10 % until now), and the number of products read by one audit (20 until now).
- Products: a photo can be added to a product: from a file, or looked for in its window, on its pages at the stores then on the internet.
- Products: one without a photo takes the one of its page at a store, when a link is added or found and the store lets its pages be read.
- Products: hygiene and household products are looked for in Open Beauty Facts and Open Products Facts. Those not known until now are asked again.

### Fixed
- Invoices: the title of the next table was added to the name of the last product of a table (« … Remise TTC Montant »). The names already imported are repaired.

## [0.9.0] - 2026-12-23
### Added
- Week: « Clear the menu » starts again from a clean sheet, after a confirmation. Placed dishes, dishes to place, proposals and meals outside tracking go. Fixed meals, meals of the past or already rated, rejected dishes and the settings of the meals stay. Recipes and the shopping list do not change.
- Recipe and discovery form: « Review by the AI ». It reads the recipe as it is on screen, compares it with similar ones from the internet, and when something is wrong proposes a corrected version, with its remarks. The main recipe only changes if that version is promoted.
- Discoveries: the date each one was found, in a sortable column and on its thumbnail, to spot those that have waited for long.
- New page « Products »: real products with barcode, brand, pack, remarks, approved or rejected; health and environment scores and composition from Open Food Facts, read little by little, with the photo.
- Invoices of Carrefour Drive (PDF) imported: products and dated prices. An invoice that does not add up is refused.
- Several stores per product, each with its icon and dated prices. One field takes the link of the product: its address says which store it is. A product is looked for on the website of a store, and controlled: same barcode, or shown as « to check ».
- Ingredients linked to products: the AI chooses, you have the last word.
- Shopping list in products: packs to buy, cost, and one or two orders when the second one is worth it. Stores in Administration.
- Audit of the products by the AI: what the composition shows, and better ones in your stores.

### Changed
- Week: one « ⋯ » button, « Options of the week », replaces « Guests of the week » and « Load the typical week », now in its menu with « Clear the menu ».
- Discoveries: the keywords and « Do not propose » of a search are folded behind « Advanced »; the button counts the words in use.
- Components: the times are centred under the title of their column.

## [0.8.9] - 2026-12-23
### Added
- Internet search: choose how the engines are used. All at once (as before), each in turn, or the first one with the next as spares. Their order is set in the table.
- Each AI provider keeps its own model: changing provider no longer empties the field.
- Servers of the local network (OpenAI-compatible API, SearXNG): certificates signed by a private authority are accepted when the authority is known to the system, or put in the data folder as `ca.crt`.

### Changed
- Administration: the AI providers and the search engines are tables. Adding and editing happen in a window, where the API key now is. Both blocks save at once.
- Administration: the model list can be read before the provider is saved.
- Administration: « Claude's built-in web search » is in the internet search block, and its help says when it is used.
- API: `GET /api/ai/providers/{id}/models` becomes `POST /api/ai/models`.

### Fixed
- A certificate refused is explained in plain words.

## [0.8.8] - 2026-12-22
### Fixed
- Internet search with several providers: their results alternate. Only the first pages found are read, and those of the first provider took every place. Same for the photos.

## [0.8.7] - 2026-12-22
### Added
- Recipe form: « Suggest the steps ». The AI writes them, one per line, from the name, the description and the ingredients, and from similar recipes found on the internet. Nothing is saved until the form is.

### Changed
- Week: the « i » says that generating again replaces the proposals not selected yet, and explains the wish of « Other dish ».
- Menu generation: « Cancel » acts at once. The menu stays as it was and another generation can start; what the AI still answers is ignored.

### Fixed
- Discoveries: the name of a dish is the one of the recipe found, no longer the title the search started from. A name that cites a food or an appliance missing from the recipe, or a time that is too short, is refused, and so is a dish already known under its new name.
- Discoveries: the photo is searched with this final name.
- Week: after a cancelled generation, the « Cancel » button of the next one works.

## [0.8.6] - 2026-12-22
Before updating: copy the whole `/data` folder, database and photos. This version rewrites the units and the tags, and makes the big photos smaller; there is no way back without the copy.

### Added
- Units of the ingredients: a closed list, chosen or completed while typing. A unit out of the list is refused by the form, the API and the MCP server, which name the right one when they know it. One already stored that is not known is kept, and reported at the next change of the recipe.
- Tags: labels in the field, those in use offered while typing.
- Administration: finds the tags that look alike (accents, plural), shows the dishes it would change, and merges them.
- Description of a dish, in a sentence or two, shown with its photo by pointing at the picture in the menu (a tap on a tablet). Written once by the AI at the start of a menu, or by hand.
- « Other dish » takes a wish (« lighter », « without meat »…): the AI then looks for a dish for this meal alone. Empty: at once and without AI, as before.
- Recipes and discoveries: « Delete » by a right click. A rejected dish never comes back; a deleted one may be found again.

### Changed
- Printed menu: A5 on the left half of an A4 sheet in landscape, to fold in two.
- Photos: the longest side is 1600 px at most (1024 before for those sent from the browser), and those already stored are made lighter once. None is ever enlarged.
- Tags are written with a capital, then in lower case.
- Recipes: the search is on the line of the filters.
- Recipe and component forms: a title above each column of the ingredients.

### Fixed
- Week: the ⋯ button stays in the middle of its cell.

## [0.8.5] - 2026-12-22
Before updating: copy the database. This version turns it into its new form, and there is no way back without the copy.

### Added
- Recipes: thumbnails or table, and filters that add up (country, status, tag, equipment, time, effort), the same in every tab.
- « Add to my week »: from a thumbnail, or by a right click in the table, on the week to plan, the one going on or the next one. The dish waits in « To place »; twice in the same week is refused.
- Known plates: a composed plate rated « Make again » is kept in the new tab « Plates », may have a photo, and is proposed first. A failed plate is never proposed again.
- « What to change next time », on a recipe rated « To improve ».
- Week: a fixed meal can be freed for one week only (padlock, or ⋯ menu), then put back. The typical week does not change.
- Recipe and component forms: an « i » says which of the two a dish is. A recipe with neither starch nor vegetable is said when it is saved.
- MCP server: an update is refused when the item was changed meanwhile (`updated_at`).

### Changed
- One status for a recipe: its last rating. Discovery (never rated), Make again, To improve, Failed. « To test » and the discoveries are now the same thing.
- Ratings: Failed, To improve, Make again. Former « Good » ratings become « To improve »; a validated recipe never rated becomes « Make again ».
- A discovery stays one until its meal is rated, even once selected.
- Failed dishes are hidden from the lists and the search; the status filter shows them.
- Administration: composed plates are a share in % (empty: the AI decides), with a number of new plates a week.
- « Other dish » picks, without AI, among the recipes, the known plates and the discoveries.
- Plate composition: the lists are in alphabetical order.

### Removed
- « Other ideas » of the week and their settings.
- A meal outside tracking no longer creates a recipe.

## [0.8.4] - 2026-12-21
### Added
- MCP server: an AI can add and update recipes, plate components and dish ideas (with a « write » token), and read the components and the ideas. No tool deletes anything; an update replaces the whole item, so the tool asks for every field.
- API: `PUT /api/ideas/{id}` renames an idea or changes its note.

### Fixed
- MCP server: an error of the API (a refused right, a wrong field) reaches the AI with its reason, instead of a bare « error ».

## [0.8.3] - 2026-12-21
### Changed
- Printed menu (A5): pure black on white, without the header and footer of the browser. Every day shows its date, its noon and its evening, empty when there is no meal; five lines for notes at the bottom.
- Week: each card on the right is as high as its content, whatever the height of the table.
- Typical week: the help of « Fixed meal » tells where to choose its seasons.

### Fixed
- The printed menu gave the day after the end of the week as its last day.

## [0.8.2] - 2026-12-20
### Added
- « The engine notes », unfolded: the meals of the remark under the pointer light up in the table.

### Changed
- « The engine notes », unfolded: a remark gives its short day highlighted in yellow, then the explanation alone, without the name of the dish, with what matters in bold.
- Scroll bars in the colours of the app, in light and dark.

### Fixed
- A menu finished at the very moment the page was reading the week could stay hidden until the page was loaded again.
- A remark of the AI gave its day twice, and its whole sentence as title.

## [0.8.1] - 2026-12-20
### Added
- « The engine notes » follows the menu: the remarks of the rules are computed again after every change of the week, without AI, also for the dishes placed by hand.
- « The engine notes »: an icon has the AI read the menu again and make its remarks, without changing any dish. It is filled when the menu changed since the AI last read it.
- Week: a button puts the dishes of the week, placed or proposed, on the days that suit them best (time, effort, starches, quiet evenings), without AI. « Undo » puts them back.

### Changed
- « The engine notes »: the remarks are grouped by type, each with its meals, always in the same order. Unfolded, they take the whole height of the column, in place of the other cards, instead of a window.
- A remark of the AI goes away when the dish it is about leaves its meal.
- Menu bar: search, theme and sign out are icons alone, as large as those of the menu, with their tooltips; a two-tone circle for the automatic theme.
- Tooltips close as soon as the pointer leaves, and never cover what is under them for the pointer.
- Ingredients: no more example text in the empty detail field.

### Fixed
- A tooltip opened by itself with the settings of a meal of the typical week.

## [0.8.0] - 2026-12-20
### Added
- Effort of a recipe: simple, normal or elaborate. The typical week sets the most effort accepted on each meal, next to the most minutes.
- The AI estimates the missing times and efforts of the recipes when a menu is made, once; what was given is never replaced.
- Meals without any limit are the ones with time to cook: the engine puts its elaborate dishes and discoveries there first.
- Leftovers: a number of people more to cook for, in the typical week and on each meal. The shopping list, the kitchen mode and the engine count them.
- Meal profiles are set in Administration: name, icon and instruction for the AI; new ones can be created.

### Changed
- Typical week: every meal shows its time, effort, profile and guests, even the default values. The guests come from the presence of each person.
- A dish of unknown time is no longer proposed on a meal with a time limit.
- « The engine notes »: « + n more » takes the place of the detail of the computation, now at the bottom of the window of the remarks.

## [0.7.1] - 2026-12-20
### Changed
- Week: more room between the table of meals and the proposals.
- « The engine notes »: the detail of the computation is quieter than the remarks, and hidden when there is nothing to say.

## [0.7.0] - 2026-12-20
### Added
- Week: a button sets the number of guests of every meal of the week in one go, and puts it back to automatic.

### Changed
- New « Espresso » theme on every page, day and night: dark brown menu bar, sand table headers and filters, cream cells. Yellow is now an accent only (titles, line under the active tab).
- Week: a narrower column for the dates, centred; a cutlery icon for a dish without a photo.
- Proposals: round arrows on both sides of the cards; the line « Drag a card onto a day » is gone, which saves height.
- Menu bar: no more tooltips on search, theme and sign out.

## [0.6.2] - 2026-12-20
### Changed
- The vegetables of a composed plate share one portion, in the shopping list and in kitchen mode: with three vegetables, a third of the portion of each.

## [0.6.1] - 2026-12-20
### Added
- Week: an « i » button explains how a week works and what each button of a proposal does (what « Reject » changes, how to undo it).
- Week: pointing at a colour of the world tour says its country and its number of recipes.

### Changed
- Week: the cards on the right are, together, as high as the table of meals.
- Week: noon and evening meals look exactly the same (same picture size); the profile and the event of a meal are on the line of the country and the guests.
- A composed plate takes up to 4 vegetables, by hand or from the menu engine, which chooses how many.
- A proposed plate can be changed before it is selected (pencil): a vegetable is taken off in one click.
- Every tooltip is laid out to be read at a glance: a title, one idea per line, bullets, the default value apart. No browser tooltip is left.
- Administration: the tabs end where the boxes below end.
- « The engine notes »: one short line per remark, written by the engine; the whole sentence shows when the line is pointed at, all of them in a window. The card shows three lines and says how many remarks are hidden.
- World tour: the top 3 of the countries, on one line.
- « Propose dishes » is now « Generate the menu ».
- The follow-up of the menu engine has its steps on one line, without « End ».
- Administration › Typical week: a table with icons; a click on a meal opens its settings (fixed meal, seasons, time, profile).

### Fixed
- Week: a proposal with a long name no longer runs over the meal below.

## [0.6.0] - 2026-12-20
### Added
- Keywords of the discovery engine, as tags: « Keywords to favour » and « Never propose » in Administration › Discoveries, and the same two lists for one search (« Search now »). An excluded word is looked for in the title, the ingredients and the tags, and the AI also drops what belongs to it (« Mexican » leaves tacos out).
- The spelling of a discovery keyword is corrected by the AI when it is added (« airfrayer » → « airfryer »); the correction is shown and can be undone. Without an AI the word stays as typed.
- New step of the discovery engine, before the titles: the AI prepares combinations of keywords from those words and its own. The last 200 combinations are remembered with what they gave and never used again, so the searches do not go round in circles. The details of a search show them.
- « Appliances that were missing » in Administration: the dishes the discovery engine left out for an appliance absent from the kitchen, counted by appliance. Once the appliance is in the list, its dishes may come back.
- A discovery search shows its progress: a counter of the recipes found, the six steps on one line, the dish being worked on and its keywords, the last dishes tried and why they were left out, the time elapsed.
- Recipe versions: what differs from the main recipe is coloured while typing (added, changed with the former value, removed with « Put back »), ingredients and steps, down to the words of a step. A closed version sums up its changes.
- Components: several can be ticked, then deleted or moved to another category at once.

### Changed
- Week: a right click on a meal opens its menu; a placed dish dragged out of the table leaves its meal and goes back to « To place »; noon and evening have the same width, and every cell is drawn, those out of the plan too.
- The follow-up of the menu engine names its steps, like the one of the discoveries.
- Recipe status « Failed » is now « Rejected », like the rating of a meal.
- A click outside any window closes it; what was changed is saved, and nothing is sent when nothing changed. A window that calls the AI closes without calling it.
- Lists of words (equipment, keywords) show their tags inside the field.
- « New version » saves the recipe first, then copies it whole; the steps of a version have one field each. An open version is saved with its recipe.
- Only appliances can keep a dish out (menus and discoveries): saucepans, ladles, dishes and other common utensils never block.
- Administration has two tabs: « Home » and « Technical ». The tabs of a page (Recipes, Administration) are on the line of its title, at the far right.
- An equipment item is always written with a capital first letter and the rest in lower case.
- The lowest rating of a meal is called « Rejected ».

### Fixed
- Menu engine: a dish waiting in « To place » kept a free meal for itself: after taking dishes off, « Propose dishes » could answer that no meal was left to find.
- Week: the guests and note windows of a meal closed as soon as they opened from its menu.
- A discovery no longer lists the whole equipment of the kitchen as needed.

## [0.5.1] - 2026-12-19
### Changed
- The original title of a recipe is written in our alphabet (« Oyakodon », no longer « 親子丼 »), titles already stored included.

### Fixed
- The details of a discovery search say where each dish is now (in stock, in the recipes, rejected, left out): a dish added to the recipes was still shown as added to the stock.
- The photo of a discovery comes from the same picture search as « Find a photo », instead of the header picture of the page, which often showed something else than the dish.

## [0.5.0] - 2026-12-19
### Added
- Import a recipe from a web page (« Import from a web page » in Recipes): the server reads the page (public addresses only), takes its schema.org recipe or else its text, and the AI rewrites it in the app format; it enters « to test » with its address, and the picture of the page is offered as its photo. One import per address.
- Recipe versions: a dated variant of the ingredients, quantities and steps, with a rating (Failed, Good, Make again) and a comment; compared with the main recipe (added, removed, changed); « Make it the main recipe » keeps the former main recipe as a version. « Add a dated note » starts the notes with today's date.
- Meal ratings in two taps (« Rate » in the menu, with the number of meals waiting): the past meals of the last 7 days with a dish, rated Failed, Good or Make again, then an optional comment. The recipe keeps its last rating: Failed makes it a failed recipe (never proposed again), Good or Make again validates a recipe to test. The engine favours the recipes and composed plates to make again; a composed plate rated Failed is never proposed again.
- Morning rating reminder by notification (Web Push): Itadaki can be added to the iPhone Home Screen (iOS 16.4 or later), notifications are turned on in Administration › Notifications, with the hour of the reminder (Paris time, 09:00 by default). When a meal of yesterday is not rated, a notification opens « Rate ». A failed send is tried again every 15 minutes and shown in the footer.
- Kitchen mode (« Kitchen » in the menu, or « Kitchen mode » in a recipe): the meals of the week, then one dish with its quantities for the guests of the meal (+ / −), one step at a time with big buttons, a timer for each duration written in a step, the screen kept on.
- Composed plates can be used: « Compose a plate » on a free meal (one protein, starch, vegetable and sauce at most), « Edit the plate » from its menu. « Add the starter components » in Recipes › Components adds about 40 everyday basics with quantities per person, to adjust. A component has a time and an « all year round » box (frozen, canned); the time of a plate is the one of its longest component.
- Discovery engine (Recipes › Discoveries): it looks for new dishes on the internet in the background, every night at the hour set in Administration until the stock is full, or now for N recipes. It chooses titles (what the stock lacks, part of them from the ideas), drops the dishes already known, rejected or failed, reads several pages for each dish, takes the best rated one (weighted by its number of reviews) and writes the recipe from that page alone. Only complete recipes are stocked: ingredients with quantities, servings, steps, time and a photo. A discovery is added to the recipes or rejected for good. Every variable is in Administration › Discoveries. A failed night is tried again every hour and shown in the footer. The first automatic search runs the day after the update.
- Original title of a recipe (« 親子丼 »), next to its name. Main starch and main protein of a recipe, read in its ingredients and correctable.
- Details of a run (Week › The engine says): the dishes that were possible, those left out and why, the menu and the remarks of each turn.
- One meal can be proposed again without touching the others, with a free instruction (« lighter, with the leeks of the fridge »): menu of the meal › Propose another dish.
- Profile of a meal (sport, treat, light), set in the typical week and changeable on each meal; the engine follows it.
- A fixed meal of the typical week can hold for some seasons only; the rest of the year the meal is to be found.

### Changed
- Menu engine rebuilt. The AI now chooses dishes in a list prepared by the app (recipes, composed plates, discoveries in stock) instead of writing recipes: faster, and only complete recipes reach the menu. Allergies and dislikes, failed dishes, equipment, time limits, duplicates and the structure of a plate are checked by code and can never be broken: a dish that does not fit is replaced, or the meal is left empty with the reason. Only the criticised meals change from one turn to the next.
- New settings of the menu in Administration: composed plates a week, same starch, same protein and same component at most N times a week, no starch twice in a row, fruit and vegetables in season, weeks before a dish is served again, number of other ideas, number of dishes shown to the AI. They are wishes: 0 or unticked = no rule. « Share of known recipes » is gone: the numbers of discoveries and of plates replace it.
- The other ideas never include a dish with an excluded ingredient or a missing equipment.
- Questions before an action (deletions, regenerating the shopping list, loading the typical week, promoting a recipe version) are asked in the app's own dialog, no longer in the browser's.

## [0.4.0] - 2026-12-18
### Added
- An ingredient has a detail apart from its name: « Carotte » + « en julienne ». The name is what is bought. A name saved with its cut (« Carotte en julienne », « Oignon émincé ») is split on save, and existing recipes and components are split once; products sold minced or grated (« Boeuf haché », « Gruyère râpé ») keep their name. The AI writes the detail apart for its new recipes.

### Changed
- Shopping list: one line per ingredient. Case, accents, « œ » and the plural are ignored, the detail too; unit spellings are merged (« pièce(s) », « pièces » and no unit; « c. à s. » and « c. à soupe »; « gousse(s) »). Quantities in different units stay on the same line: « 1 pièce + 200 g ».
- Footer like the other admin apps: centered line « Itadaki <version> · <commit> », then the app state: AI not set up (link to Administration) and the last engine run, its day and time in Paris, ✓ or failed (link to the week). « What's new » shows the latest versions one by one; the reload pill also follows a new commit.

- `itadaki import` completes the base and never overwrites it: a setting of the dataset is taken only while the base still has its default value (recipes and ideas were already skipped by name).

### Removed
- One-off needs of the week: the field is gone from the Week page, the API and the engine (the text already written stays in the database, unused).

### Fixed
- Windows (recipe, component, what's new) could scroll sideways: a hidden « i » bubble still took room.

## [0.3.0] - 2026-12-18
### Added
- Recipe photos: add one from the device or pick one found on the internet by the search providers; shown in the recipe list and on the meal where the dish is placed. Pictures are shrunk by the browser and stored in the data folder; internet pictures are downloaded only from public addresses.
- Engine progress while it runs: current step, turn, elapsed time.
- Night theme; the theme follows the device (auto) or is set to day or night.
- Log line for each call to an AI provider (duration, tokens).
- Kitchen equipment list in Administration (add, remove, no duplicate); recipes and components tick their equipment in that list, written with the list spelling.
- Country of a recipe, apart from its tags, with its flag next to the dish (recipe list, week); a tag naming a country becomes the country. Flags: flag-icons (MIT).
- Search everywhere with Cmd+K (Ctrl+K) or the magnifier of the top bar: recipes, components, ideas, weeks and shopping lists, one block per domain; arrows, Enter and Escape.
- « Equipment » column in the recipe and component lists; a tag naming an item of the equipment list becomes equipment (existing tags moved). Search finds recipes by their equipment.
- Preparation and cooking times of a recipe (form, « Time » column; the AI gives them for its discoveries). Each meal of the typical week may have a maximum time: « Place » and the AI only put a dish where preparation + cooking fits.
- Week page API: select places the dish at once; « other dish » without AI; clear the proposals waiting for a choice; other ideas completed up to 8 with recipes of the base (never served recently, countries varied); a running engine can be stopped (at its next step).
- « Place » button: puts the selected dishes on the free meals, on the meal planned by the AI first, else on the first free meal.

### Changed
- New Week page: one proposal per free meal, shown in its row (✓ select, ↻ other dish, ✕ reject); a « Semaine prête à » card with the percentage and « Sélectionner les n et faire la liste » (proposals selected and placed, then the shopping list made and opened); the engine follow-up takes its place while it runs, with « Annuler »; « Tour du monde » and « Découvertes » cards; the engine remarks in « Le moteur signale ». Engine proposals as photo cards in a carousel (tabs Tout, Créneaux libres, Autres idées, À placer), dragged onto a meal with the mouse, the finger or the keyboard. A dish on a meal leaves the carousel. A ⋯ menu per meal replaces the checkbox and the guests pill.
- Look shared by every page: titles in Bricolage Grotesque (OFL, served by the app), yellow highlighter kept for the active menu tab and the titles, rounder cards (20 px) and buttons (12 px), standard shadcn/ui components (Radix: tooltip, menu, tabs, popover). French texts no longer address the user as « tu ».
- A click outside the recipe or component window saves and closes it, like « Save » (an invalid form stays open).
- A placed dish dropped onto a meal holding another dish swaps meals with it (the other dish used to go back to « to place »).
- Printed menu: A5 portrait filling the page, a list by day (name marked like the page titles, one full line per meal, thin grey rule between days), dates of the week in small print.
- Web searches and search providers are queried at the same time.
- « Keep » is now « Select »; dish names are always shown in full; the select button is an icon.
- Day colors: white page, very pale yellow cards, yellow top bar and table headers; centered menu.
- The placed-meals counter turns red, orange, then green.
- Help texts of the proposal lists moved behind « i »; dish descriptions on two lines at most.
- The key of a provider just added can be pasted at once.

### Fixed
- A discovery dropped straight on a meal now enters the recipes, like a selected one.
- After an update, the browser could keep running the previous interface: the page is now always checked again (`Cache-Control: no-cache`).
- A deleted recipe leaves every week: its proposals showed « ? » as name; those left by earlier deletions are removed.
- Current and coming weeks follow the typical week of Administration (covered meals, fixed meals), except the meals changed by hand in the week; before, a change only reached new weeks.
- Times sent by the API carry their time zone (the engine timer started at « 60 min »).
- Vertical scrollbar in the top menu.
- Dialogs are named by their title (screen readers).

## [0.2.0] - 2026-12-18
### Added
- Several AI providers in Administration (Anthropic, OpenAI, OpenRouter, OpenAI-compatible API), each with its key; the model is chosen per provider, with the provider's model list.
- Several internet search providers (Tavily, Brave Search, SearXNG); every enabled one is queried, a provider that fails does not stop the others.
- Info hints (« i ») on the Administration fields.
- Manual add of a recipe to the week: visible confirmation, keyboard (Enter), and creation of an unknown recipe in one step.
- Toast messages after actions and on errors.

### Changed
- The number of guests of a meal follows the people present (Administration) until it is set by hand; existing weeks switch to automatic.
- Interface redesign: compact controls on desktop (touch size kept on tablets), new week grid, proposal list, tables, Administration sections, login page.
- The configuration and keys of version 0.1 are taken over automatically.

### Fixed
- Select chevrons no longer overflow nor cover the text.
- The number of guests was 0 on weeks created before the people were set up (and so were the shopping list quantities).
- Adding a recipe by hand gave no feedback and did nothing when no recipe matched.

## [0.1.0] - 2026-12-17
### Added
- Weekly menu: consecutive meal slots from the week start meal (14 by default, set in Administration), prefilled from the typical week (covered slots, guests, fixed meals), autosaved and resumed.
- Menu engine: proposals from known recipes, composed plates and discoveries, checked by a constraint checker, an AI nutritionist and an AI red team, with a bounded number of iterations.
- Keep, reject or regenerate a dish (with an instruction); place dishes on slots by drag and drop, also by finger on a tablet.
- A discovery enters the recipe base, « to test », only when kept.
- Shopping list computed from the placed meals (quantities scaled to the guests), habits, consumables and a free notepad; grouped by store category.
- Recipes, dish ideas (an idea becomes a full recipe written by the AI) and plate components.
- Administration: number of meals per week, typical week, guests with dislikes and presence, constraints, engine settings, AI prompts, internet search (Claude, Tavily, SearXNG), shopping categories, API keys of external services, API tokens, language (French or English).
- API keys (Claude, Tavily) set in Administration: stored in the database, never shown back, never readable with an API token.
- Read-only MCP server: search recipes, read a recipe, read the week menu and the shopping list.
- Password created at first launch with a one-time code written in the container logs.
- A5 print of the week menu.
