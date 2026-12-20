"""Kitchen equipment (R-EQUIP-01, R-EQUIP-02).

- R-EQUIP-01: the equipment of a recipe or a component is written as in the Administration list (« four » and
  « Four » are the same item, written « Four » when the list says so). An item missing from the list is kept as
  written: the menu checker then reports it (R-CHK-02).
- R-EQUIP-02: the Administration list has no empty item and no duplicate (case and accents ignored).
- R-EQUIP-03: equipment is not a tag: a tag naming an item of the list becomes equipment and leaves the tags.
- R-EQUIP-04: only appliances can keep a dish out. Pans, ladles and the like are supposed to be there.
- R-EQUIP-05: the appliances that made a discovery impossible are counted, to help decide what to buy.
- R-EQUIP-06: an item of the list is written with a capital first letter and the rest in lower case, however typed.
"""

from __future__ import annotations

import re
from collections.abc import Iterable

from itadaki.domain.shopping import normalize_name

# R-EQUIP-04: first words of what every kitchen has…
_BASIC = re.compile(
    r"^(casserole|poele|sauteuse|sautoir|marmite|cocotte|faitout|fait-tout|louche|ecumoire|spatule|maryse|fouet|"
    r"saladier|bol|jatte|recipient|passoire|chinois|tamis|couteau|ciseau|planche|rouleau|plat|moule|ramequin|"
    r"cuillere|cuiller|fourchette|baguette|pince|papier|film|ficelle|torchon|rape|econome|eplucheur|mandoline|"
    r"mortier|pilon|presse-agrume|presse-ail|pinceau|emporte|verre|doseur|balance|thermometre|minuteur|grille|"
    r"bain|couvercle|assiette|brochette|pique|cure|panier|plaque|hotte|refrigerateur|frigo|congelateur|"
    r"pan|pot|saucepan|skillet|ladle|whisk|bowl|knife|board|spoon|tray|sieve|grater|fridge|freezer|hob|stove)"
    r"(s|x)?\b"
)
# … unless the rest of the name says it is an appliance (« fouet électrique », « cocotte-minute », « grille-pain »).
_APPLIANCE = re.compile(r"(electri|minute|pression|pressure|mixeur|mixer|robot|cuiseur|cooker|grille-pain|grille pain)")


def blocking(name: str) -> bool:
    """R-EQUIP-04: whether a dish that needs this is impossible without it."""
    key = normalize_name(name)
    return bool(key) and (bool(_APPLIANCE.search(key)) or not _BASIC.match(key))


def missing(names: Iterable[str], catalog: Iterable[str]) -> list[str]:
    """R-CHK-02, R-EQUIP-04: the appliances absent from the list. An empty list means « not configured »: none."""
    owned = {normalize_name(c) for c in catalog}
    return [n for n in unique(names) if owned and blocking(n) and normalize_name(n) not in owned]


def count_missing(refused: Iterable[tuple[str, list[str]]], catalog: Iterable[str]) -> list[dict[str, object]]:
    """R-EQUIP-05: (dish, appliances it lacked) → one line per appliance still absent, the most wanted first."""
    owned = {normalize_name(c) for c in catalog}
    found: dict[str, tuple[str, list[str]]] = {}
    for dish, names in refused:
        for name in unique(names):
            if (key := normalize_name(name)) not in owned:
                found.setdefault(key, (tidy(name), []))[1].append(dish)
    lines = sorted(found.values(), key=lambda x: (-len(x[1]), x[0]))
    return [{"name": name, "count": len(dishes), "dishes": dishes} for name, dishes in lines]


def tidy(name: str) -> str:
    """R-EQUIP-06: « four À PIZZA » → « Four à pizza »."""
    name = " ".join(name.split())
    return name[:1].upper() + name[1:].lower()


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
