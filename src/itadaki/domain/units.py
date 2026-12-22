"""Units of the ingredients of a recipe or a component (R-UNIT-01). Deterministic, no AI (D-03).

R-UNIT-01: one closed list. The API and the MCP server refuse any other unit, and name the right one when they know it.
« No unit » is « pièce » when there is a quantity, and stays empty without one (« sel »). What the app reads elsewhere
(an AI, an import, a former base) is written as in the list when the spelling is known; the rest is kept as it is, to
be corrected at the next change.
"""

from __future__ import annotations

import re

from itadaki.domain.ingredients import fold

PIECE = "pièce"
UNITS = (
    "g",
    "kg",
    "ml",
    "cl",
    "l",
    "c. à s.",
    "c. à c.",
    PIECE,
    "gousse",
    "tranche",
    "pincée",
    "sachet",
    "cube",
    "rouleau",
    "feuille",
    "filet",
    "bouquet",
)

_SPOON = r"(?:c|cs|cuil|cuill|cuiller|cuillere|cuilleree)"
_SPELLINGS = {
    "gr": "g",
    "gramme": "g",
    "kilo": "kg",
    "kilogramme": "kg",
    "millilitre": "ml",
    "centilitre": "cl",
    "litre": "l",
    "cs": "c. à s.",
    "cas": "c. à s.",
    "cc": "c. à c.",
    "cac": "c. à c.",
    "pc": PIECE,
    "u": PIECE,
    "unite": PIECE,
    "rouleaux": "rouleau",
}
_BY_KEY = {fold(u).rstrip("."): u for u in UNITS} | _SPELLINGS


def find(text: str) -> str | None:
    """The unit of the list that text means (« c a s », « cuillères à soupe », « gousse(s) »), None when unknown."""
    key = re.sub(r"\(e?[sx]\)", "", fold(text)).rstrip(". ")
    if key in _BY_KEY:
        return _BY_KEY[key]
    words = [w[:-1] if len(w) > 2 and w.endswith("s") else w for w in re.split(r"[\s.]+", key) if w]
    single = " ".join(words)
    if single in _BY_KEY:
        return _BY_KEY[single]
    if spoon := re.fullmatch(rf"{_SPOON} (?:a )?(s|soupe|c|cafe)", single):
        return "c. à s." if spoon[1].startswith("s") else "c. à c."
    return None


def tidy(unit: str, quantity: float | None) -> str:
    """The unit to store: as in the list when it is known, else as written."""
    unit = " ".join(unit.split())
    if not unit:
        return PIECE if quantity is not None else ""
    return find(unit) or unit


def same(unit: str) -> str:
    """R-SHOP-02: one spelling per unit, to add or compare quantities; no unit is « pièce »."""
    return find(unit) or " ".join(unit.split()) or PIECE


def refusal(unit: str) -> str | None:
    """Why a typed unit is refused, None when it is in the list or empty."""
    unit = unit.strip()
    if not unit or unit in UNITS:
        return None
    if right := find(unit):
        return f"unknown unit « {unit} »: write « {right} »"
    return f"unknown unit « {unit} »: use one of {', '.join(UNITS)}"
