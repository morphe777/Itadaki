"""Shopping list computation. Deterministic, no AI (D-03)."""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass, field

# R-SHOP-02: simple unit conversions. Mass in grams, volume in millilitres. Other units are kept as written.
_MASS = {"g": 1.0, "gr": 1.0, "gramme": 1.0, "grammes": 1.0, "kg": 1000.0}
_VOLUME = {"ml": 1.0, "cl": 10.0, "dl": 100.0, "l": 1000.0, "litre": 1000.0, "litres": 1000.0}


def normalize_name(name: str) -> str:
    """Key used to group ingredients: lower case, no accents, single spaces."""
    text = unicodedata.normalize("NFKD", name.strip().lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
    return " ".join(text.split())


def to_base(quantity: float | None, unit: str) -> tuple[float | None, str]:
    """Convert to the base unit of its dimension (g or ml). Unknown units are returned trimmed."""
    u = unit.strip().lower().rstrip(".")
    if u in _MASS:
        return (None if quantity is None else quantity * _MASS[u]), "g"
    if u in _VOLUME:
        return (None if quantity is None else quantity * _VOLUME[u]), "ml"
    return quantity, unit.strip()


def display(quantity: float | None, unit: str) -> tuple[float | None, str]:
    """Readable unit: kg from 1000 g, cl from 100 ml, l from 1000 ml."""
    if quantity is None:
        return None, unit
    if unit == "g" and quantity >= 1000:
        return round(quantity / 1000, 3), "kg"
    if unit == "ml" and quantity >= 1000:
        return round(quantity / 1000, 3), "l"
    if unit == "ml" and quantity >= 100:
        return round(quantity / 10, 2), "cl"
    return round(quantity, 2), unit


@dataclass(frozen=True)
class Need:
    """An ingredient needed by one meal, already scaled to its guests."""

    name: str
    quantity: float | None
    unit: str
    meal_label: str


@dataclass
class Line:
    name: str
    quantity: float | None
    unit: str
    meals: list[str] = field(default_factory=list)


def scale(quantity: float | None, guests: int, base_servings: int) -> float | None:
    """R-SHOP-01: recipe quantity × guests of the meal / base servings of the recipe."""
    if quantity is None:
        return None
    return quantity * guests / max(base_servings, 1)


def per_person(quantity: float | None, guests: int) -> float | None:
    """R-SHOP-01: a component quantity is given per person."""
    return None if quantity is None else quantity * guests


def group(needs: list[Need]) -> list[Line]:
    """R-SHOP-02: one line per ingredient and unit dimension, quantities summed. Order: first appearance."""
    lines: dict[tuple[str, str], Line] = {}
    for n in needs:
        qty, unit = to_base(n.quantity, n.unit)
        key = (normalize_name(n.name), unit.lower())
        line = lines.get(key)
        if line is None:
            line = lines[key] = Line(n.name.strip(), qty, unit)
        elif qty is not None:
            line.quantity = qty if line.quantity is None else line.quantity + qty
        if n.meal_label not in line.meals:
            line.meals.append(n.meal_label)
    out = []
    for line in lines.values():
        q, u = display(line.quantity, line.unit)
        out.append(Line(line.name, q, u, line.meals))
    return out
