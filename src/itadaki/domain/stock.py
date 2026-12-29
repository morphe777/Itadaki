"""What is left at home of what lasts for weeks: rice, oil, spices (R-LAST). Deterministic, no AI (D-03).

A recipe takes a spoon of oil; the bottle is not bought again each time. For a line of the menu:

1. The answer given this week decides (« Is there any left? »).
2. More than half a pack is needed: it is asked, no rhythm can tell.
3. An answer of the four weeks before still holds: there is some at home, left or bought then.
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

ANSWER = timedelta(weeks=4)  # how long an answer holds
WEEK = timedelta(days=7)
GIVEN_UP = timedelta(weeks=4)  # not bought again so long after it ran out: no longer wanted
PURCHASES = 3  # days of purchase needed to tell a rhythm
BIG = 0.5  # share of a pack
_FRESH = re.compile(
    r"\b(frais|fraiche|fruits?|legumes?|viandes?|boucherie|volailles?|poissons?|poissonnerie|cremerie|laitiers?"
    r"|charcuterie|traiteur|boulangerie|pains?|fresh|vegetables?|meat|fish|dairy|bakery|deli)\b"
)


_KEPT = re.compile(r"\b(boites?|conserves?|bocal|bocaux|surgelee?s?|sec|secs|seche?s?|canned|tinned|frozen|dried)\b")


def keeps(aisle: str, name: str) -> bool:
    """R-LAST-01: what is not in a fresh aisle lasts. Aisle not known: meat, fish, eggs, cheese and vegetables do not,
    unless their name says tinned, frozen or dried."""
    if aisle:
        return _FRESH.search(ingredients.fold(aisle)) is None
    if _KEPT.search(ingredients.fold(name)):
        return True
    return foods.protein_of([(name, None, "")]) in ("", "pulses") and not season.is_vegetable(name)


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
