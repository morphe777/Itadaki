"""Rules of the discovery engine (R-DISC-01..05). Deterministic, no AI (D-03).

- R-DISC-01: a discovery is a recipe nobody rated yet; the first rating of a meal makes it known. Added by the engine,
  it is complete: ingredients with their quantities (seasonings apart), steps, servings (so the
  quantities follow the guests), a time, plausible quantities and a photo.
- R-DISC-02: never the same dish twice: a title already in the recipes (failed ones included) or already searched is
  refused, by its French or its original name.
- R-DISC-03: several pages are read for a dish, the best one first: weighted rating (few reviews pull it towards an
  average), then complete structured data. A rating counts only from a minimum number of reviews; under the minimum
  rating the page is refused.
- R-DISC-04: the automatic run fills the stock up to its target, at most N recipes a day, the first time the day
  after the installation.
- R-DISC-05: what the stock lacks guides the titles: countries, vegetables of the coming weeks, starches, proteins,
  quick dishes.
- R-DISC-06: the original title is written in our alphabet (« Oyakodon », not « 親子丼 »).
- R-DISC-07: the details of a search say where each dish is now: a discovery, rated, rejected, left out.
- R-DISC-08: keywords give a direction: those of Administration are favoured, those of a search by hand are in every
  combination. They never close the search: the AI completes them.
- R-DISC-09: an excluded word never enters the stock: Administration's always apply, those of a search are added. Whole
  words, singular or plural, in the title, the ingredients and the tags; a country by its name (« mexicain »).
- R-DISC-10: before the titles, the AI prepares combinations of keywords; one already tried is never used again (the
  last 200), so that the engine does not go round in circles.
- R-DISC-11: the spelling of a keyword is corrected by the AI when it is added (« airfrayer » → « airfryer »), never its
  meaning; without an AI the word stays as typed.
- R-DISC-14: a discovery is named after the recipe written from the page, not after the title searched. A name citing a
  food or an appliance the recipe does not use, or a time shorter than its own, is refused, and so is the name of a
  dish already known.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any

from itadaki.domain import country as countries_of
from itadaki.domain import foods, ingredients, kitchen, season, shopping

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


# ---------------------------------------------------------------- keywords (R-DISC-08..10)

COMBO_WORDS = 4  # words in a combination, at most
COMBO_MEMORY = 200  # combinations remembered


_SAME_WORD = 0.6  # under this likeness, a « correction » is another word


def corrected(typed: str, proposed: str) -> str:
    """R-DISC-11: the spelling proposed by the AI, only when it is still the same word; else what was typed."""
    proposed = " ".join(proposed.split())
    likeness = SequenceMatcher(None, ingredients.fold(typed), ingredients.fold(proposed), autojunk=False).ratio()
    return proposed if 0 < len(proposed) <= 60 and likeness >= _SAME_WORD else typed


def excluded_by(terms: list[str], texts: list[str], country: str = "") -> str | None:
    """R-DISC-09: the excluded term found in one of these texts, or naming this country; None when there is none."""
    keys = [title_key(t) for t in texts]
    for term in terms:
        words = title_key(term)
        if words and (any(words <= k for k in keys) or (country and countries_of.code_of_tag(term) == country)):
            return term
    return None


def new_combos(
    proposed: list[list[str]], asked: list[str], excluded: list[str], used: list[list[str]], count: int
) -> list[list[str]]:
    """R-DISC-10: the combinations to search: never tried, nothing excluded, with a word asked for when there are some.

    When nothing is left of what the AI proposed, the words asked for are searched as they are: a search by hand always
    follows them."""
    seen = {title_key(" ".join(words)) for words in used}
    wanted = [k for k in map(title_key, asked) if k]
    out: list[list[str]] = []
    for combo in proposed:
        words = [w.strip() for w in combo if w.strip()][:COMBO_WORDS]
        key = title_key(" ".join(words))
        if not key or key in seen or excluded_by(excluded, [" ".join(words)]):
            continue
        if wanted and not any(w <= key for w in wanted):
            continue
        seen.add(key)
        out.append(words)
    return out[:count] or [[w] for w in asked][:count]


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


_TIME_IN_NAME = re.compile(r"\b(\d{1,3}) ?(?:min|mn|minutes?)\b")


def misnamed(name: str, items: list[str], used: list[str], owned: list[str], minutes: int | None) -> list[str]:
    """R-DISC-14: what the name of a dish promises and its recipe does not hold. ``items``: ingredient names;
    ``used``: the appliances of the recipe; ``owned``: those of the kitchen, the only ones looked for in the name."""
    absent = [*foods.proteins_absent(name, items), *season.vegetables_absent(name, items)]
    text = shopping.normalize_name(name).replace("air fryer", "airfryer")
    has = {shopping.normalize_name(e) for e in used}
    for appliance in owned:
        key = shopping.normalize_name(appliance)
        if key and key not in has and re.search(rf"\b(au|aux|a la|a l.) ?{re.escape(key)}\b", text):
            absent.append(appliance)
    out = [f"le nom cite « {x} », absent de la recette" for x in dict.fromkeys(absent)]
    if (m := _TIME_IN_NAME.search(text)) and minutes is not None and minutes > int(m.group(1)):
        out.append(f"le nom annonce {m.group(1)} min, la recette en demande {minutes}")
    return out


def tidy_steps(steps: list[str]) -> list[str]:
    """R-STEPS-01: the steps written by an AI: without the number or the dash it may put in front, its lines cut
    anywhere joined again. R-STEPS-02: a title, a bullet or a tip keeps its own line."""
    out = []
    for step in steps:
        lines: list[str] = []
        for line in (" ".join(x.split()) for x in step.splitlines()):
            if not line:
                continue
            if all(x.startswith("## ") for x in lines):  # the step itself, under its title
                line = re.sub(r"^(?:\d{1,2}\s?[.)]|[-•*])\s+", "", line)
            elif not line.startswith(("- ", "> ", "## ")):
                line = f"{lines.pop()} {line}"
            lines.append(line)
        out.append("\n".join(lines))
    return kitchen.regroup(out)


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
