"""Composed plates (R-PLATE-01, R-TIME-02). Deterministic, no AI (D-03).

- R-PLATE-01: a plate is made of components: at most one protein, one starch, one sauce and VEGETABLES_MAX vegetables.
  By hand, one component is enough; a plate of the menu engine needs a protein, a starch and a vegetable (R-CHK-06);
  it chooses the number of vegetables.
- R-PLATE-03: the vegetables of a plate share one portion: with three of them, a third of the portion of each. The other
  components are always whole.
- R-PLATE-04: a plate is known by its components, whatever their order; rated « make again », it is kept with the
  recipes, with its photo.
- R-TIME-02: the components cook side by side: the time of a plate is the one of its longest component, unknown when
  no component has a time.
"""

from __future__ import annotations

from collections import Counter

CATEGORIES = ("protein", "starch", "vegetable", "sauce")
NEEDED = ("protein", "starch", "vegetable")
VEGETABLES_MAX = 4


def key(ids: list[int]) -> str:
    """R-PLATE-04: the same components are the same plate."""
    return "-".join(map(str, sorted(ids)))


def valid_by_hand(categories: list[str]) -> bool:
    """R-PLATE-01."""
    limits = {"vegetable": VEGETABLES_MAX}
    return bool(categories) and all(n <= limits.get(c, 1) for c, n in Counter(categories).items())


def complete(categories: list[str]) -> bool:
    """R-CHK-06: one protein, one starch, one to VEGETABLES_MAX vegetables, at most one sauce."""
    return valid_by_hand(categories) and set(NEEDED) <= set(categories)


def portion(category: str, categories: list[str]) -> float:
    """R-PLATE-03: the part of its quantities a component counts for, in a plate of these categories."""
    return 1 / categories.count(category) if category == "vegetable" else 1


def minutes(times: list[int | None]) -> int | None:
    """R-TIME-02."""
    return max((t for t in times if t is not None), default=None)
