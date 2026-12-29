"""Products: scores, packs to buy, control of a product found, stores compared. Deterministic, no AI (D-03)."""

from __future__ import annotations

import math
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from itertools import combinations
from statistics import median
from typing import Any, Literal

from itadaki.domain import ingredients, shopping, units

GRADES = "abcde"
APPROVED, REJECTED = "approved", "rejected"
PACK_UNITS = ("g", "kg", "ml", "cl", "l", "pièce")


def valid_ean(code: str) -> bool:
    """The last digit of a barcode (8, 12, 13 or 14 digits) checks the others."""
    if not re.fullmatch(r"\d{8}|\d{12,14}", code):
        return False
    digits = [int(c) for c in reversed(code)]
    return (digits[0] + 3 * sum(digits[1::2]) + sum(digits[2::2])) % 10 == 0


def aisle(text: str, aisles: Sequence[str]) -> str:
    """R-PROD-03: the aisle of the list this one is, whatever its case, accents or plural; "" = to be classified."""
    wanted = ingredients.key(text)
    return next((a for a in aisles if wanted and ingredients.key(a) == wanted), "")


# ---------------------------------------------------------------- scores


def health(nutriscore: str, nova: int | None) -> str:
    """R-SCORE-01: the Nutri-Score, one letter lower when the product is ultra-processed (NOVA 4). "" = not known."""
    if nutriscore not in GRADES or not nutriscore:
        return ""
    return GRADES[min(GRADES.index(nutriscore) + (nova == 4), 4)]


def rank(letter: str) -> int:
    """To compare two grades: a = 0 … e = 4, not known = after them all."""
    return GRADES.index(letter) if letter and letter in GRADES else 5


# ---------------------------------------------------------------- packs to buy (R-PACK-01)

SPOONS = {"c. à s.": 15.0, "c. à c.": 5.0}  # ml
_STOCK = re.compile(r"^(bouillon|fumet|fond (de|d) (veau|volaille|boeuf|legume|poisson))\b")
STOCK = 20.0  # grams of cubes or powder for one litre: a cube of 10 g makes 50 cl


def weights_of(name_key: str, known: Mapping[str, float]) -> dict[str, float]:
    """R-PACK-01: grams of one unit of an ingredient. « l » is there for what is bought dry and used diluted."""
    return {**({"l": STOCK} if _STOCK.match(name_key) else {}), **known}


@dataclass(frozen=True)
class Packs:
    count: int
    sure: bool  # False: the quantity could not be compared to the pack, one is counted


def _parts(quantity: float | None, unit: str) -> list[tuple[float, str]]:
    """The amounts of a shopping line; « 2 pièce + 250 g » (R-SHOP-02) has several."""
    if quantity is not None:
        return [(quantity, unit)]
    found = [re.fullmatch(r"([\d.,]+) (.+)", x.strip()) for x in unit.split(" + ")]
    return [(float(m[1].replace(",", ".")), m[2]) for m in found if m] if all(found) else []


def share(
    quantity: float | None, unit: str, amount: float | None, amount_unit: str, weights: Mapping[str, float]
) -> float | None:
    """How many times a pack a need is; None when they cannot be compared. weights: grams of one unit of this
    ingredient (« pièce » → 120). One gram and one millilitre count the same, unless the weights hold « l »: grams of
    a dry product that make one litre (stock)."""
    parts = _parts(quantity, unit)
    if not parts or not amount:
        return None
    size, size_unit = shopping.to_base(amount, amount_unit)
    assert size is not None
    total = 0.0
    for qty, u in parts:
        base, base_unit = shopping.to_base(qty, units.same(u))
        assert base is not None
        if base_unit == "ml" and size_unit != "ml" and "l" in weights:
            base, base_unit = base / 1000 * weights["l"], "g"
        piece = weights.get(units.PIECE)
        if size_unit == units.PIECE:
            if base_unit == units.PIECE:
                total += base
            elif base_unit in ("g", "ml") and piece:
                total += base / piece
            else:
                return None
        elif base_unit in ("g", "ml"):
            total += base
        elif grams := weights.get(base_unit) or SPOONS.get(base_unit):
            total += base * grams
        else:
            return None
    return total / size


def packs(
    quantity: float | None,
    unit: str,
    amount: float | None,
    amount_unit: str,
    weights: Mapping[str, float],
    missing: int,
) -> Packs:
    """R-PACK-01: how many packs cover a need. missing: % of a pack that may be missing before one more is bought."""
    n = share(quantity, unit, amount, amount_unit, weights)
    return Packs(1, False) if n is None else Packs(max(1, math.ceil(round(n - missing / 100, 6))), True)


DEAR = 4  # times


def doubtful(price: float, others: Sequence[float]) -> bool:
    """R-PACK-02: so much dearer by the kilo than the other products of the ingredient that the size of its pack must
    be wrong: « 100 g » for a bag of 700 g."""
    return bool(others) and price > DEAR * median(others)


def per_unit(price: float | None, amount: float | None, amount_unit: str) -> tuple[float, str] | None:
    """Price for one kilo, one litre or one piece: what compares two packs."""
    if price is None or not amount:
        return None
    size, unit = shopping.to_base(amount, amount_unit)
    assert size is not None
    if unit in ("g", "ml"):
        return round(price / size * 1000, 2), "kg" if unit == "g" else "l"
    return round(price / size, 2), unit


# ---------------------------------------------------------------- is it the right product? (R-CHECK-01)

Verdict = Literal["same", "equivalent", "unsure", "wrong"]
_EMPTY = {"de", "du", "des", "le", "la", "les", "a", "au", "aux", "en", "et", "l", "d", "sans", "avec", "pour", "x"}


@dataclass(frozen=True)
class Item:
    """What is known of a product, wanted or found."""

    name: str
    brand: str = ""
    ean: str = ""
    amount: float | None = None
    unit: str = ""
    bio: bool | None = None


@dataclass(frozen=True)
class Check:
    verdict: Verdict
    reasons: list[str] = field(default_factory=list)  # ean | name | brand | amount | bio


def _words(text: str) -> set[str]:
    found = re.findall(r"[a-z]+|\d+", ingredients.key(text.replace("'", " ").replace("’", " ")))
    return {w for w in found if w not in _EMPTY}


def is_bio(*texts: str) -> bool:
    return any({"bio", "biologique"} & _words(t) for t in texts)


def check(wanted: Item, found: Item) -> Check:
    """R-CHECK-01: same barcode = the product itself. Else its name, brand, pack and « bio » are compared:
    wrong = it does not replace the product; unsure = to be looked at by someone."""
    if wanted.ean and wanted.ean == found.ean:
        return Check("same", ["ean"])
    a = _words(wanted.name) - _words(wanted.brand) - {"bio"}
    b = _words(f"{found.name} {found.brand}")
    share = len(a & b) / len(a) if a else 0.0
    if share < 0.34:
        return Check("wrong", ["name"])
    bio = wanted.bio if wanted.bio is not None else is_bio(wanted.name, wanted.brand)
    found_bio = found.bio if found.bio is not None else is_bio(found.name, found.brand)
    if bio and not found_bio:
        return Check("wrong", ["bio"])
    reasons = []
    if wanted.brand and not _words(wanted.brand) <= b:
        reasons.append("brand")
    size, unit = shopping.to_base(wanted.amount, wanted.unit)
    other, other_unit = shopping.to_base(found.amount, found.unit)
    if size and other and unit == other_unit:
        if not 0.5 <= other / size <= 2:
            return Check("wrong", ["amount"])
        if not 0.75 <= other / size <= 1.34:
            reasons.append("amount")
    elif size or other:
        reasons.append("amount")
    if share < 0.6:
        reasons.append("name")
    return Check("unsure" if {"name", "amount"} & set(reasons) else "equivalent", reasons)


# ---------------------------------------------------------------- what a store shows instead (R-CHECK-02, R-CART-05)

_SIZE = re.compile(r"(\d+\s*[x×]\s*)?\d+([.,]\d+)?\s*(kg|g|ml|cl|l)\b")
_SMALL = {"de", "du", "des", "le", "la", "les", "l", "d", "a", "au", "aux", "en", "et", "bio", "biologique"}


@dataclass(frozen=True)
class Shown:
    """A product among the results of a store."""

    item: Item
    bought: bool = False  # the store says that the user already bought it


def _all_words(text: str) -> set[str]:
    """Every word that makes a product another one: « sans », « entier », « 5 »… Not its size."""
    found = re.findall(r"[a-z]+|\d+", _SIZE.sub(" ", ingredients.fold(text)))
    return {w[:-1] if len(w) > 3 and w[-1] in "sx" else w for w in found if w not in _SMALL}


def _ratio(wanted: Item, found: Item) -> float | None:
    """How many times the pack wanted; None when both are not known."""
    size, unit = shopping.to_base(wanted.amount, wanted.unit)
    other, other_unit = shopping.to_base(found.amount, found.unit)
    return other / size if size and other and unit == other_unit else None


def _is_bio(x: Item) -> bool:
    return x.bio if x.bio is not None else is_bio(x.name, x.brand)


def _same_but_size(wanted: Item, found: Item) -> bool:
    """R-CHECK-02: same brand, same name, both « bio » or not; a pack from half to twice the one wanted."""
    brand = _all_words(wanted.brand)
    if not brand or brand != _all_words(found.brand) or _is_bio(wanted) != _is_bio(found):
        return False
    if _all_words(wanted.name) - brand != _all_words(found.name) - brand:
        return False
    if not wanted.amount:
        return True
    ratio = _ratio(wanted, found)
    return ratio is not None and 0.5 <= ratio <= 2


def choose(
    wanted: Item, names: Sequence[str], shown: Sequence[Shown], ask: bool = False
) -> tuple[int | None, list[int]]:
    """Among the results of a store: the one to take without asking (R-CHECK-02), and three to choose from (R-CART-05).
    names: how the shopping list calls the product. ask: nothing is taken without asking (R-LAST-07)."""
    same = [i for i, s in enumerate(shown) if _same_but_size(wanted, s.item)]
    if wanted.amount:
        same.sort(key=lambda i: abs(math.log(_ratio(wanted, shown[i].item) or 1)))
    elif len({(shown[i].item.amount, shown[i].item.unit) for i in same}) > 1:
        same = []  # which size? The user knows

    asked = [_words(wanted.name) - _words(wanted.brand) - {"bio"}, *(_words(n) - {"bio"} for n in names)]

    def order(i: int) -> tuple[bool, bool, float, bool]:
        found = shown[i].item
        words = _words(f"{found.name} {found.brand}")
        share = max((len(a & words) / len(a) for a in asked if a), default=0.0)
        if share < 0.34:
            return (True, True, 0.0, True)
        ratio = _ratio(wanted, found)
        far = ratio is not None and not 0.5 <= ratio <= 2
        return (_is_bio(wanted) and not _is_bio(found), not shown[i].bought, -share, far)

    orders = {i: order(i) for i in range(len(shown))}
    close = [i for i in sorted(orders, key=lambda i: orders[i]) if orders[i][2]]
    if ask:
        return None, list(dict.fromkeys([*same, *close]))[:3]
    return (same[0] if same else None), close[:3]


# ---------------------------------------------------------------- one order or two (R-ORDER-01)


@dataclass(frozen=True)
class StoreRule:
    id: str
    min_order: float = 0
    fee: float = 0


@dataclass(frozen=True)
class Order:
    stores: list[str]
    total: float  # fees included
    lines: dict[int, str]  # line -> store
    subtotals: dict[str, float]
    below: list[str]  # stores whose smallest order is not reached


def _order(costs: Mapping[int, Mapping[str, float]], stores: Sequence[StoreRule]) -> Order:
    lines: dict[int, str] = {}
    sub = {s.id: 0.0 for s in stores}
    for line, prices in costs.items():
        offers = [(prices[s.id], n, s.id) for n, s in enumerate(stores) if s.id in prices]
        if offers:
            price, _, store = min(offers)
            lines[line] = store
            sub[store] += price
    used = [s for s in stores if sub[s.id] > 0]
    total = sum(sub[s.id] + s.fee for s in used)
    below = [s.id for s in used if sub[s.id] < s.min_order]
    return Order([s.id for s in used], round(total, 2), lines, {k: round(v, 2) for k, v in sub.items()}, below)


def compare(
    costs: Mapping[int, Mapping[str, float]], stores: Sequence[StoreRule], saving: float
) -> dict[str, Any] | None:
    """R-ORDER-01: the store that sells the most lines, then the cheapest. Two stores are advised only when they sell
    more lines, or save at least `saving` on the lines the first one sells, fees included and smallest orders reached.
    """
    single = [o for o in (_order(costs, [s]) for s in stores) if o.lines]
    if not single:
        return None
    best = min(single, key=lambda o: (bool(o.below), -len(o.lines), o.total))
    two = None
    for pair in combinations(stores, 2):
        if best.stores[0] not in (pair[0].id, pair[1].id):
            continue
        o = _order(costs, pair)
        if len(o.stores) < 2 or o.below:
            continue
        # Compared on the same lines: those only the second store sells are not a saving, nor a loss.
        fees = {s.id: s.fee for s in pair}
        same = {k: v for k, v in costs.items() if k in best.lines}
        gain = best.total - sum(min(v[s] for s in o.stores if s in v) for v in same.values()) - sum(fees.values())
        more = len(o.lines) - len(best.lines)
        if (more > 0 or gain >= saving) and (two is None or (more, gain) > (two[1], two[2])):
            two = (o, more, round(gain, 2))
    return {"best": best, "two": two[0] if two else None, "more": two[1] if two else 0, "saving": two[2] if two else 0}
