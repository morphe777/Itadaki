"""Composed plates (R-PLATE-01, R-TIME-02). Deterministic, no AI (D-03).

- R-PLATE-01: a plate is made of components, at most one per category (protein, starch, vegetable, sauce). By hand,
  one component is enough; a plate of the menu engine needs a protein, a starch and a vegetable (R-CHK-06).
- R-TIME-02: the components cook side by side: the time of a plate is the one of its longest component, unknown when
  no component has a time.
"""

from __future__ import annotations

CATEGORIES = ("protein", "starch", "vegetable", "sauce")
NEEDED = ("protein", "starch", "vegetable")


def valid_by_hand(categories: list[str]) -> bool:
    """R-PLATE-01."""
    return bool(categories) and len(categories) == len(set(categories))


def complete(categories: list[str]) -> bool:
    """R-CHK-06: one protein, one starch, one vegetable, at most one sauce."""
    return valid_by_hand(categories) and set(NEEDED) <= set(categories)


def minutes(times: list[int | None]) -> int | None:
    """R-TIME-02."""
    return max((t for t in times if t is not None), default=None)
