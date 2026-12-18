"""Kitchen mode (R-COOK-01): quantities for the guests of the meal, timers read in the steps. No AI (D-03)."""

from __future__ import annotations

import re

# « 20 min », « 6 minutes », « 20 à 30 minutes » (the shorter: check, then go on), « 1 h », « 1 h 30 », « 2 heures »
_DURATION = re.compile(
    r"(?P<h>\d+)\s*(?:h|heures?)\b\s*(?P<hm>\d{1,2})?|(?P<m>\d+)(?:\s*(?:à|-|ou)\s*\d+)?\s*(?:min\b|minutes?\b|mn\b)",
    re.IGNORECASE,
)


def timers(step: str) -> list[int]:
    """R-COOK-01: the durations written in a step, in minutes, in their order, without duplicates."""
    out: list[int] = []
    for m in _DURATION.finditer(step):
        minutes = int(m["h"]) * 60 + int(m["hm"] or 0) if m["h"] else int(m["m"])
        if 0 < minutes <= 24 * 60 and minutes not in out:
            out.append(minutes)
    return out
