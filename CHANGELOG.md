# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions: [SemVer](https://semver.org/).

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
