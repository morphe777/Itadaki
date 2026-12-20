"""R-PLACE-06: the same dishes on better days, without AI.

The dishes of the table change places between them; none is added or removed. The best arrangement is the one with the
fewest remarks of the rules (what may not be served first), then the fewest dishes moved to another kind of meal
(profile, event, leftovers), then the fewest dishes moved.
"""

from __future__ import annotations

from collections.abc import Hashable, Mapping
from itertools import combinations

from itadaki.domain.menu import Brief, Menu, by_hand, score

Cost = tuple[int, int, int, int]


def arrange(b: Brief, menu: Menu, movable: list[int], kinds: Mapping[int, Hashable]) -> dict[int, int]:
    """movable: the meals whose dish may change; kinds: the kind of each. Returns, for each of them, the meal its new
    dish comes from. Search: the best exchange of two dishes, as long as one helps; then of three, to leave a dead
    end."""
    source = {p: p for p in movable}

    def cost(s: dict[int, int]) -> Cost:
        hard, soft = score(by_hand(b, {**menu, **{p: menu[q] for p, q in s.items()}}))
        away = sum(kinds[p] != kinds[q] for p, q in s.items())
        return hard, soft, away, sum(p != q for p, q in s.items())

    def turned(*meals: int) -> dict[int, int]:
        """Each meal takes the dish of the next one."""
        return {**source, **{p: source[q] for p, q in zip(meals, (*meals[1:], meals[0]), strict=True)}}

    best = cost(source)
    while True:
        pairs = [turned(p, q) for p, q in combinations(movable, 2)]
        found = min(((cost(s), n) for n, s in enumerate(pairs)), default=None)
        if found is not None and found[0] < best:
            best, source = found[0], pairs[found[1]]
            continue
        for p, q, r in combinations(movable, 3):
            better = next((s for s in (turned(p, q, r), turned(p, r, q)) if cost(s) < best), None)
            if better is not None:
                best, source = cost(better), better
                break
        else:
            return source
