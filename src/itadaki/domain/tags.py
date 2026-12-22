"""Tags of the recipes and components (R-TAG-01, R-TAG-02). Deterministic, no AI (D-03).

- R-TAG-01: a tag is written with a capital first letter and the rest in lower case, however typed; the same tag is
  never twice on an item (case and accents ignored).
- R-TAG-02: tags that look alike (case, accents, « œ », plural) are found, to be merged on request in Administration.
"""

from __future__ import annotations

from collections.abc import Iterable

from itadaki.domain import equipment
from itadaki.domain.ingredients import fold


def tidy(names: Iterable[str]) -> list[str]:
    """R-TAG-01"""
    seen: set[str] = set()
    out = []
    for name in names:
        tag = equipment.tidy(name)
        if tag and fold(tag) not in seen:
            seen.add(fold(tag))
            out.append(tag)
    return out


def _key(tag: str) -> str:
    words = fold(tag).replace("-", " ").split()
    return " ".join(w[:-1] if len(w) > 3 and w[-1] in "sx" else w for w in words)


def alike(names: Iterable[str]) -> list[list[str]]:
    """R-TAG-02: the groups of two tags or more that look alike."""
    groups: dict[str, list[str]] = {}
    for name in sorted(set(names), key=fold):
        groups.setdefault(_key(name), []).append(name)
    return [g for g in groups.values() if len(g) > 1]


def merge(names: list[str], gone: Iterable[str], kept: str) -> list[str]:
    """R-TAG-02: the tags of an item once ``gone`` are replaced by ``kept``."""
    keys = {fold(g) for g in gone}
    return tidy(kept if fold(n) in keys else n for n in names)
