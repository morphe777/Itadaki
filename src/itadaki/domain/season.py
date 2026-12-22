"""Vegetables in season (R-SEASON-01). No AI (D-03).

Months in metropolitan France: open data of ADEME (https://impactco2.fr/api/v1/fruitsetlegumes?month=1..12, read on
19-12-2026), vegetables only. Garlic, onion and shallot are in that list but ignored here: they keep all winter and
season every dish. A vegetable missing from the list has no season: never reported.
"""

from __future__ import annotations

import re

from itadaki.domain import ingredients

MONTHS: dict[str, tuple[int, ...]] = {
    "Artichaut": (5, 6, 7, 8, 9),
    "Asperge": (4, 5, 6),
    "Aubergine": (6, 7, 8, 9),
    "Betterave": (1, 2, 3, 10, 11, 12),
    "Blette": (6, 7, 8, 9, 10, 11),
    "Brocoli": (9, 10, 11),
    "Carotte": (1, 2, 3, 9, 10, 11, 12),
    "Chou": (1, 2, 3, 10, 11, 12),
    "Chou de Bruxelles": (1, 2, 3, 10, 11, 12),
    "Chou-fleur": (1, 2, 3, 9, 10, 11, 12),
    "Concombre": (5, 6, 7, 8, 9, 10),
    "Courge": (1, 9, 10, 11, 12),
    "Courgette": (5, 6, 7, 8, 9, 10),
    "Céleri": (1, 2, 3, 10, 11, 12),
    "Endive": (1, 2, 3, 4, 5, 10),
    "Épinard": (1, 2, 3, 4, 5, 9, 10, 11, 12),
    "Fenouil": (4, 6, 7, 8, 9, 10, 11),
    "Haricot vert": (6, 7, 8, 9, 10),
    "Laitue": (5, 6, 7, 8, 9),
    "Mâche": (1, 2, 10, 11, 12),
    "Navet": (1, 2, 3, 4, 5, 10, 11, 12),
    "Panais": (1, 2, 3, 10, 11, 12),
    "Petit pois": (5, 6, 7),
    "Poireau": (1, 2, 3, 4, 9, 10, 11, 12),
    "Poivron": (6, 7, 8, 9),
    "Potiron": (1, 9, 10, 11, 12),
    "Radis": (3, 4, 5, 6),
    "Salsifis": (1, 2, 3, 11, 12),
    "Tomate": (6, 7, 8, 9),
    "Topinambour": (1, 2, 11, 12),
}
_BY_KEY = {tuple(ingredients.key(name).split()): months for name, months in MONTHS.items()}
_NAME = {tuple(ingredients.key(w) for w in re.split(r"[ -]", ingredients.fold(n))): n.lower() for n in MONTHS}
# Kept food has no season: frozen, canned, dried, in paste or sauce.
_KEPT = (
    "surgele",
    "conserve",
    "boite",
    "bocal",
    "sec",
    "seche",
    "confit",
    "concentre",
    "concasse",
    "pele",
    "coulis",
    "puree",
    "sauce",
    "jus",
    "poudre",
    "pickle",
    "graine",
    "pelee",
    "passata",
)

# Vegetables that season nothing here (no season known), but do make a side dish.
_OTHER = {
    "champignon", "shiitake", "salade", "roquette", "avocat", "mais", "soja", "pousse", "gombo", "germe", "legume",
    "bok", "pak", "edamame", "cresson", "crudite", "cornichon", "kimchi", "algue", "ratatouille",
}  # fmt: skip

SEASONS: dict[str, tuple[int, ...]] = {
    "winter": (12, 1, 2),
    "spring": (3, 4, 5),
    "summer": (6, 7, 8),
    "autumn": (9, 10, 11),
}


def _months(name: str) -> tuple[int, ...] | None:
    words = ingredients.key(name.replace("-", " ")).split()
    for size in (3, 2, 1):  # « chou fleur » before « chou »
        for i in range(len(words) - size + 1):
            months = _BY_KEY.get(tuple(words[i : i + size]))
            if months is not None:
                return months
    return None


def is_vegetable(name: str) -> bool:
    """R-DISH-01: a vegetable of the calendar, fresh or kept. Onion, garlic and shallot only season a dish."""
    words = ingredients.key(name.replace("-", " ")).split()
    return _months(name) is not None or bool(_OTHER & set(words) and "sauce" not in words)


# R-DISC-14: other words for the same vegetable.
_SAME = {"butternut": "courge", "potimarron": "courge", "potiron": "courge", "daikon": "radis", "mooli": "radis"}


def _named(text: str) -> list[str]:
    """The vegetables of the calendar cited in a text, « chou-fleur » before « chou »."""
    words = [ingredients.key(w) for w in re.split(r"[^\w]+", ingredients.fold(text)) if w]
    words = [_SAME.get(w, w) for w in words]
    out, i = [], 0
    while i < len(words):
        size = next((n for n in (3, 2, 1) if tuple(words[i : i + n]) in _NAME), 0)
        if size:
            out.append(_NAME[tuple(words[i : i + size])])
        i += size or 1
    return out


def vegetables_absent(name: str, items: list[str]) -> list[str]:
    """R-DISC-14: the vegetables a dish name cites and that are in no ingredient."""
    present = {v for i in items for v in _named(i)}
    return [v for v in _named(name) if v not in present]


def out_of_season(names: list[str], month: int) -> list[str]:
    """R-SEASON-01: the fresh vegetables of the list that do not grow in this month. ``names``: ingredient names,
    with their detail (« Haricots verts surgelés » has no season)."""
    out = []
    for name in names:
        if any(w.startswith(_KEPT) for w in ingredients.fold(name).replace(",", " ").split()):
            continue
        months = _months(name)
        if months is not None and month not in months:
            out.append(name)
    return out


def vegetables(month: int) -> list[str]:
    """The vegetables in season in this month."""
    return [name for name, months in MONTHS.items() if month in months]


def season_of(month: int) -> str:
    return next(s for s, months in SEASONS.items() if month in months)
