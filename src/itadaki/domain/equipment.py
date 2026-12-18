"""Kitchen equipment (R-EQUIP-01, R-EQUIP-02).

- R-EQUIP-01: the equipment of a recipe or a component is written as in the Administration list (« four » and
  « Four » are the same item, written « Four » when the list says so). An item missing from the list is kept as
  written: the menu checker then reports it (R-CHK-02).
- R-EQUIP-02: the Administration list has no empty item and no duplicate (case and accents ignored).
"""

from __future__ import annotations

from collections.abc import Iterable

from itadaki.domain.shopping import normalize_name


def unique(names: Iterable[str]) -> list[str]:
    """R-EQUIP-02: stripped, non-empty, first spelling kept for duplicates."""
    seen: set[str] = set()
    out: list[str] = []
    for name in names:
        name = " ".join(name.split())
        key = normalize_name(name)
        if key and key not in seen:
            seen.add(key)
            out.append(name)
    return out


def spell(names: Iterable[str], catalog: Iterable[str]) -> list[str]:
    """R-EQUIP-01: each name written as in the catalog when it is there; duplicates removed."""
    by_key = {normalize_name(c): c for c in catalog}
    return unique(by_key.get(normalize_name(n), n) for n in names)
