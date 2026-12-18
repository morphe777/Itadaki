"""Time of a dish and time allowed for a meal (R-TIME-01, R-PLACE-02).

- R-TIME-01: a recipe has a preparation time and a cooking time, in minutes, each unknown until given. The time of
  a dish is preparation + cooking, counting only what is known; unknown when both are.
- R-PLACE-02: a meal of the typical week may have a maximum time. A dish fits a meal when its time is unknown, the
  meal has no maximum, or the time is at most the maximum.
"""

from __future__ import annotations


def total_minutes(prep: int | None, cook: int | None) -> int | None:
    """R-TIME-01."""
    if prep is None and cook is None:
        return None
    return (prep or 0) + (cook or 0)


def fits(minutes: int | None, max_minutes: int | None) -> bool:
    """R-PLACE-02."""
    return minutes is None or max_minutes is None or minutes <= max_minutes
