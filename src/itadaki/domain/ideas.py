"""Ideas taken from the recipe base, without AI (R-IDEAS-01).

R-IDEAS-01: after a run, the « other ideas » of the week (engine bonus dishes) are completed, up to the number set in
Administration, with recipes of the base: never a failed or forbidden one, never one already in the week, never one
served in the weeks before (number of weeks set in Administration).
Order: recipes never served first, then the served ones, least recently served first. Inside each of these two groups,
a recipe whose country is not yet in the week (nor already picked) goes first, so the ideas vary.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class Candidate:
    id: int
    country: str
    last_served: date | None  # None = never served


def pick(candidates: list[Candidate], week_countries: set[str], n: int) -> list[int]:
    """R-IDEAS-01: up to n recipe ids, in the order above."""
    seen = {c for c in week_countries if c}
    out: list[int] = []
    never = sorted((c for c in candidates if c.last_served is None), key=lambda c: c.id)
    served = sorted((c for c in candidates if c.last_served is not None), key=lambda c: (c.last_served, c.id))
    for pool in (never, served):
        while pool and len(out) < n:
            chosen = next((c for c in pool if c.country and c.country not in seen), pool[0])
            pool.remove(chosen)
            out.append(chosen.id)
            if chosen.country:
                seen.add(chosen.country)
    return out
