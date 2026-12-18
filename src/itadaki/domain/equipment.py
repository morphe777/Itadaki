"""Kitchen equipment (R-EQUIP-01, R-EQUIP-02).

- R-EQUIP-01: the equipment of a recipe or a component is written as in the Administration list (« four » and
  « Four » are the same item, written « Four » when the list says so). An item missing from the list is kept as
  written: the menu checker then reports it (R-CHK-02).
- R-EQUIP-02: the Administration list has no empty item and no duplicate (case and accents ignored).
- R-EQUIP-03: equipment is not a tag: a tag naming an item of the list becomes equipment and leaves the tags.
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


def split_tags(names: Iterable[str], tags: Iterable[str], catalog: Iterable[str]) -> tuple[list[str], list[str]]:
    """R-EQUIP-03: (equipment, tags): tags naming a catalog item join the equipment, spelled as in the catalog."""
    by_key = {normalize_name(c): c for c in catalog}
    moved = [by_key[normalize_name(t)] for t in tags if normalize_name(t) in by_key]
    rest = [t for t in tags if normalize_name(t) not in by_key]
    return spell([*names, *moved], catalog), rest


def spell(names: Iterable[str], catalog: Iterable[str]) -> list[str]:
    """R-EQUIP-01: each name written as in the catalog when it is there; duplicates removed."""
    by_key = {normalize_name(c): c for c in catalog}
    return unique(by_key.get(normalize_name(n), n) for n in names)
