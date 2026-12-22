"""Ingredient names (R-ING-01, R-SHOP-02); their units are in units.py. Deterministic, no AI (D-03).

An ingredient is what is bought (« Carotte »); how it is cut or prepared is its detail (« en julienne »).
"""

from __future__ import annotations

import re
import unicodedata

# R-ING-01: words that describe a preparation, never a product. Masculine/feminine/plural forms are matched.
_PARTICIPLES = (
    "emince",
    "hache",
    "rape",
    "cisele",
    "coupe",
    "pele",
    "ecrase",
    "tranche",
    "concasse",
    "egoutte",
    "epluche",
    "detaille",
    "lave",
    "presse",
)
_ADVERBS = {"finement", "grossierement"}
# R-ING-01: products sold already minced or grated: their name is kept whole (folded, singular).
_SOLD_AS_IS = {
    "boeuf hache",
    "viande hachee",
    "porc hache",
    "veau hache",
    "steak hache",
    "agneau hache",
    "poulet hache",
    "fromage rape",
    "gruyere rape",
    "emmental rape",
    "comte rape",
    "parmesan rape",
    "mozzarella rapee",
}
_CUTS = sorted(
    (
        "julienne",
        "des",
        "cubes",
        "lamelles",
        "rondelles",
        "lanieres",
        "morceaux",
        "tranches",
        "quartiers",
        "batonnets",
        "brunoise",
        "fines lamelles",
        "fines tranches",
        "petits des",
        "petits morceaux",
        "gros morceaux",
        "demi-rondelles",
    ),
    key=len,
    reverse=True,
)


def fold(text: str) -> str:
    """Lower case, no accents, ligatures spelt out (œ → oe), single spaces."""
    text = text.strip().lower().replace("œ", "oe").replace("æ", "ae")
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    return " ".join(text.split())


def _is_participle(word: str) -> bool:
    w = fold(word)
    return any(re.fullmatch(p + r"e?s?", w) for p in _PARTICIPLES)


def split_detail(name: str) -> tuple[str, str]:
    """R-ING-01: « Carotte en julienne » → (« Carotte », « en julienne »).

    Moves to the detail: text in brackets, text after a comma, and trailing preparation words
    (émincé, haché, râpé…, « en » + a cut, finement…). The name keeps at least one word.
    """
    details: list[str] = []
    text = name.strip()
    for m in re.findall(r"\(([^)]*)\)", text):
        if m.strip():
            details.append(m.strip())
    text = re.sub(r"\s*\([^)]*\)\s*", " ", text).strip()
    if "," in text:
        text, rest = text.split(",", 1)
        if rest.strip():
            details.insert(0, rest.strip())
        text = text.strip()
    tail: list[str] = []
    while len(text.split()) > 1 and _plain(text) not in _SOLD_AS_IS:
        words = text.split()
        cut = next((c for c in _CUTS if fold(" ".join(words[-len(c.split()) - 1 :])) == "en " + c), None)
        n = len(cut.split()) + 1 if cut is not None else 1
        if cut is None and not (_is_participle(words[-1]) or fold(words[-1]) in _ADVERBS):
            break
        if n >= len(words):
            break
        tail.insert(0, " ".join(words[-n:]))
        text = " ".join(words[:-n])
    if tail:
        details.insert(0, " ".join(tail))
    return text.strip(), ", ".join(details)


def _singular(word: str) -> str:
    return word[:-1] if len(word) > 3 and word[-1] in "sx" else word


def _plain(text: str) -> str:
    return " ".join(_singular(w) for w in fold(text).split())


def key(name: str) -> str:
    """R-SHOP-02: grouping key of an ingredient: its name without detail, folded, each word in the singular."""
    return _plain(split_detail(name)[0])
