"""Time and effort of a dish, and what a meal allows (R-TIME-01, R-EFFORT-01, R-PLACE-02).

- R-TIME-01: a recipe has a preparation time and a cooking time, in minutes, each unknown until given. The time of
  a dish is preparation + cooking, counting only what is known; unknown when both are.
- R-EFFORT-01: the effort of a recipe is simple, normal or elaborate, unknown until given. A composed plate is simple.
- R-PLACE-02: a meal of the typical week may have a maximum time and a maximum effort (elaborate = no limit). A dish
  fits when it is under both. What is unknown does not fit under a limit.
- R-MENU-10: a meal without any limit is a quiet one, with time to cook.
"""

from __future__ import annotations

from typing import Literal

Effort = Literal["simple", "normal", "elaborate"]
EFFORTS: tuple[Effort, ...] = ("simple", "normal", "elaborate")
PLATE_EFFORT: Effort = "simple"


def total_minutes(prep: int | None, cook: int | None) -> int | None:
    """R-TIME-01."""
    if prep is None and cook is None:
        return None
    return (prep or 0) + (cook or 0)


def fits(minutes: int | None, max_minutes: int | None) -> bool:
    """R-PLACE-02: time."""
    return max_minutes is None or (minutes is not None and minutes <= max_minutes)


def rank(effort: str) -> int:
    """From 1 (simple) to 3 (elaborate); 0 = unknown."""
    return EFFORTS.index(effort) + 1 if effort in EFFORTS else 0


def effort_fits(effort: str, max_effort: str) -> bool:
    """R-PLACE-02: effort."""
    return max_effort == "elaborate" or 0 < rank(effort) <= rank(max_effort)


def quiet(max_minutes: int | None, max_effort: str) -> bool:
    """R-MENU-10."""
    return max_minutes is None and max_effort == "elaborate"
