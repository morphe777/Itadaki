"""What is left at home of what lasts for weeks: rice, oil, spices (R-LAST). Deterministic, no AI (D-03).

A recipe takes a spoon of oil; the bottle is not bought again each time. For a line of the menu:

1. The answer given this week decides (« Is there any left? »).
2. More than half a pack is needed: it is asked, no rhythm can tell.
3. An answer given before still holds (R-LAST-06): there is some at home, left or bought then.
4. The invoices give the rhythm, from three days of purchase: at home as long as the last one lasts the whole week.
5. Otherwise it is asked.

Without an answer, it is bought: nothing is ever missing because of this rule.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from datetime import date, timedelta
from typing import Literal

from itadaki.domain import foods, ingredients, season

State = Literal["home", "buy", "ask"]
Why = Literal["answer", "big", "recent", "rhythm", "unknown"]

FRESH = timedelta(weeks=1)  # R-LAST-06: how long « some is left » holds, by aisle
GROCERY = timedelta(weeks=3)
HOUSEHOLD = timedelta(weeks=4)
LONGEST = 365  # days between two purchases, at most
WEEK = timedelta(days=7)
GIVEN_UP = timedelta(weeks=4)  # not bought again so long after it ran out: no longer wanted
PURCHASES = 3  # days of purchase needed to tell a rhythm
BIG = 0.5  # share of a pack
_FRESH = re.compile(
    r"\b(frais|fraiche|fruits?|legumes?|viandes?|boucherie|volailles?|poissons?|poissonnerie|cremerie|laitiers?"
    r"|charcuterie|traiteur|boulangerie|pains?|fresh|vegetables?|meat|fish|dairy|bakery|deli)\b"
)


_HOUSEHOLD = re.compile(
    r"\b(hygiene|beaute|parfumerie|maison|menage|entretien|droguerie|household|cleaning|home|beauty)\b"
)
_KEPT = re.compile(r"\b(boites?|conserves?|bocal|bocaux|surgelee?s?|sec|secs|seche?s?|canned|tinned|frozen|dried)\b")


def household(aisle: str) -> bool:
    """An aisle whose products are not eaten."""
    return _HOUSEHOLD.search(ingredients.fold(aisle)) is not None


def keeps(aisle: str, name: str) -> bool:
    """R-LAST-01: what is not in a fresh aisle lasts. Aisle not known: meat, fish, eggs, cheese and vegetables do not,
    unless their name says tinned, frozen or dried."""
    if aisle:
        return _FRESH.search(ingredients.fold(aisle)) is None
    if _KEPT.search(ingredients.fold(name)):
        return True
    return foods.protein_of([(name, None, "")]) in ("", "pulses") and not season.is_vegetable(name)


def holds(aisle: str, name: str) -> timedelta:
    """R-LAST-06: how long « some is left » holds while nobody knows how often it is bought."""
    if not keeps(aisle, name):
        return FRESH
    return HOUSEHOLD if household(aisle) else GROCERY


def rhythm(purchases: Sequence[tuple[date, float]]) -> int | None:
    """R-LAST-07: days between two purchases, on average; None = too few to tell."""
    days = {day for day, _ in purchases}
    if len(days) < PURCHASES:
        return None
    return max(1, round((max(days) - min(days)).days / (len(days) - 1)))


def runs_out(purchases: Sequence[tuple[date, float]], every: int | None) -> date | None:
    """R-LAST-07: what is written by hand always wins over the invoices."""
    if every is None:
        return lasts_until(purchases)
    return max(day for day, _ in purchases) + timedelta(days=every) if purchases else None


def lasts_until(purchases: Sequence[tuple[date, float]]) -> date | None:
    """R-LAST-02: the day the last purchase runs out, at the rhythm of those before; None = too few to tell."""
    days: dict[date, float] = {}
    for day, amount in purchases:
        days[day] = days.get(day, 0) + amount
    if len(days) < PURCHASES:
        return None
    first, last = min(days), max(days)
    used = sum(days.values()) - days[last]
    return last + timedelta(days=round(days[last] * (last - first).days / used))


def to_restock(start: date, until: date | None) -> bool:
    """R-LAST-04: what no recipe uses is proposed when it runs out before the end of the week."""
    return until is not None and start - GIVEN_UP <= until < start + WEEK


def decide(start: date, until: date | None, big: bool, answer: bool | None, recent: bool) -> tuple[State, Why]:
    """R-LAST-03, for the week that begins on `start`. answer: some left (or not), said this week."""
    if answer is not None:
        return ("home" if answer else "buy"), "answer"
    if big:
        return "ask", "big"
    if recent:
        return "home", "recent"
    if until is not None:
        return ("home" if until >= start + WEEK else "buy"), "rhythm"
    return "ask", "unknown"
