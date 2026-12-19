"""Rules of the discovery engine (R-DISC-01..05). Deterministic, no AI (D-03).

- R-DISC-01: a discovery is complete: ingredients with their quantities (seasonings apart), steps, servings (so the
  quantities follow the guests), a time, plausible quantities and a photo.
- R-DISC-02: never the same dish twice: a title already in the recipes (failed ones included) or among the
  discoveries, whatever their status, is refused, by its French or its original name.
- R-DISC-03: several pages are read for a dish, the best one first: weighted rating (few reviews pull it towards an
  average), then complete structured data. A rating counts only from a minimum number of reviews; under the minimum
  rating the page is refused.
- R-DISC-04: the automatic run fills the stock up to its target, at most N recipes a day, the first time the day
  after the installation.
- R-DISC-05: what the stock lacks guides the titles: countries, vegetables of the coming weeks, starches, proteins,
  quick dishes.
- R-DISC-06: the original title is written in our alphabet (« Oyakodon », not « 親子丼 »).
- R-DISC-07: the details of a search say where each dish is now: in stock, in the recipes, rejected, left out.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from typing import Any

from itadaki.domain import foods, ingredients, season, shopping

Amount = foods.Amount

_SMALL_WORDS = {"a", "au", "aux", "de", "du", "la", "le", "les", "l", "d", "et", "en", "un", "une", "facon"}
_SEASONING = re.compile(
    r"\b(sel|poivre|huile|epice|herbe|persil|coriandre|ciboulette|basilic|menthe|thym|romarin|laurier|origan|aneth|"
    r"sesame|piment|paprika|cumin|curcuma|cannelle|muscade|shichimi|togarashi|furikake|eau|glacon|fleur)\b"
)
QUICK_MINUTES = 30
_AVERAGE, _WEIGHT = 4.0, 20  # R-DISC-03: a page starts as if it had 20 reviews at 4 out of 5
# R-DISC-01: grams (and ml) per person of everything weighed in the recipe.
_MIN_PER_PERSON, _MAX_PER_PERSON = 80, 1800


def title_key(name: str) -> frozenset[str]:
    """R-DISC-02: the words that make a title, folded and singular, without small words."""
    words = re.split(r"[^\w]+", ingredients.fold(name))
    return frozenset(ingredients.key(w) for w in words if w and w not in _SMALL_WORDS)


def _latin(text: str) -> bool:
    letters = [c for c in text if c.isalpha()]
    return bool(letters) and all("LATIN" in unicodedata.name(c, "") for c in letters)


def latin_title(title: str) -> str:
    """R-DISC-06: the part of a title in our alphabet, « 親子丼 (Oyakodon) » → « Oyakodon »; empty when none."""
    title = title.strip()
    if _latin(title):
        return title
    parts = (p.strip() for p in re.split(r"[()（）/·]", title))
    return next((p for p in parts if _latin(p)), "")


def _title_keys(name: str, original: str) -> set[frozenset[str]]:
    """The titles a dish answers to: « 親子丼 (Oyakodon) » also counts as « 親子丼 » and as « Oyakodon »."""
    parts = [name, original, *re.split(r"[()（）/·]", original)]
    return {k for k in map(title_key, parts) if k}


class Known:
    """R-DISC-02: every dish already seen, by its French and its original name."""

    def __init__(self, names: list[tuple[str, str]]) -> None:
        self.keys: set[frozenset[str]] = set()
        for name, original in names:
            self.add(name, original)

    def add(self, name: str, original: str = "") -> None:
        self.keys |= _title_keys(name, original)

    def has(self, name: str, original: str = "") -> bool:
        return not self.keys.isdisjoint(_title_keys(name, original))


# ---------------------------------------------------------------- pages (R-DISC-03)


def _number(value: Any) -> float | None:
    try:
        return float(str(value).replace(",", "."))
    except ValueError:
        return None


def rating_of(recipe: dict[str, Any] | None) -> tuple[float | None, int]:
    """Rating out of 5 and number of reviews, from the schema.org aggregateRating of a page."""
    data = (recipe or {}).get("aggregateRating")
    if isinstance(data, list):
        data = data[0] if data else None
    if not isinstance(data, dict):
        return None, 0
    value, best = _number(data.get("ratingValue")), _number(data.get("bestRating")) or 5.0
    count = _number(data.get("ratingCount")) or _number(data.get("reviewCount")) or 0
    if value is None or best <= 0 or not 0 <= value <= best:
        return None, 0
    return round(value / best * 5, 2), int(count)


def page_score(recipe: dict[str, Any] | None, min_rating: float, min_reviews: int) -> float | None:
    """R-DISC-03: the higher the better; None = page refused (rated too low)."""
    if recipe is None:
        return 0.0  # only text: read last
    rating, count = rating_of(recipe)
    if rating is None or count < min_reviews:
        rating, count = _AVERAGE, 0
    elif rating < min_rating:
        return None
    weighted = (_AVERAGE * _WEIGHT + rating * count) / (_WEIGHT + count)
    full = bool(recipe.get("recipeIngredient")) and bool(recipe.get("recipeInstructions"))
    return weighted + (2.0 if full else 0.0) + (0.5 if recipe.get("image") else 0.0)


# ---------------------------------------------------------------- complete recipe (R-DISC-01)


def problems(items: list[Amount], steps: list[str], servings: int, minutes: int | None) -> list[str]:
    """R-DISC-01: what is missing in a recipe; an empty list means it is complete (photo checked apart)."""
    out = []
    if len(items) < 2:
        out.append("ingrédients absents")
    bare = [n for n, q, _ in items if q is None and not _SEASONING.search(ingredients.key(n))]
    if bare:
        out.append("sans quantité : " + ", ".join(bare[:5]))
    if len([s for s in steps if s.strip()]) < 2:
        out.append("étapes absentes")
    if minutes is None:
        out.append("temps inconnu")
    total = 0.0
    weighed = 0
    for _, quantity, unit in items:
        amount, base = shopping.to_base(quantity, unit)
        if amount is not None and base in ("g", "ml"):
            total += amount
            weighed += 1
    per_person = total / max(servings, 1)
    if per_person > _MAX_PER_PERSON or (weighed == len(items) and items and per_person < _MIN_PER_PERSON):
        out.append(f"quantités peu plausibles : {per_person:.0f} g par personne")
    return out


# ---------------------------------------------------------------- what the stock lacks (R-DISC-05)


@dataclass(frozen=True)
class Stocked:
    country: str
    starch: str
    protein: str
    minutes: int | None


def needs(stock: list[Stocked], countries: list[str], month: int) -> dict[str, Any]:
    """R-DISC-05: what the next titles should bring, least present first."""
    by_country = Counter(s.country for s in stock)
    by_starch, by_protein = Counter(s.starch for s in stock), Counter(s.protein for s in stock)
    quick = sum(1 for s in stock if s.minutes is not None and s.minutes <= QUICK_MINUTES)
    return {
        "countries": sorted(countries, key=lambda c: by_country[c]),
        "vegetables_in_season": season.vegetables(month),
        "starches_to_favour": sorted(foods.STARCHES, key=lambda x: by_starch[x])[:4],
        "proteins_to_favour": sorted(foods.PROTEINS, key=lambda x: by_protein[x])[:5],
        "quick_dishes_wanted": quick * 2 < len(stock) or not stock,
        "quick_minutes": QUICK_MINUTES,
    }


def auto_count(target: int, ready: int, per_day: int, added_today: int) -> int:
    """R-DISC-04: how many recipes the automatic run looks for."""
    return max(min(target - ready, per_day - added_today), 0)
