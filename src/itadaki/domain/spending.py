"""What the invoices say of the spending and of the prices (R-SPEND). Deterministic, no AI (D-03)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class Purchase:
    product_id: int
    day: date
    count: int
    price: float  # one unit, before discount
    grams: float | None = None  # weighed product: the weight of this very piece


@dataclass(frozen=True)
class Trend:
    """R-SPEND-02: the price of a product from its first purchase to the last one. unit: « kg » when it is weighed."""

    first: float
    last: float
    unit: str

    @property
    def percent(self) -> float:
        return round((self.last / self.first - 1) * 100, 1)


def spent(purchases: Sequence[Purchase]) -> float:
    return round(sum(p.price * p.count for p in purchases), 2)


def trend(purchases: Sequence[Purchase]) -> Trend | None:
    """None: bought on one day only, or weighed on some days and not on others (two pieces of cheese do not weigh the
    same: their prices cannot be compared)."""
    rows = sorted(purchases, key=lambda p: p.day)
    if not rows or rows[0].day == rows[-1].day:
        return None
    weighed = [p.grams for p in rows if p.grams]
    if weighed and len(weighed) < len(rows):
        return None
    first, last = (p.price * 1000 / p.grams if p.grams else p.price for p in (rows[0], rows[-1]))
    return Trend(round(first, 2), round(last, 2), "kg" if weighed else "") if first > 0 else None


def inflation(products: Sequence[Sequence[Purchase]]) -> tuple[float, int] | None:
    """R-SPEND-03: the same products at their last price rather than at their first one, in %, each one counting for
    what is spent on it; and on how many products."""
    then = now = 0.0
    compared = 0
    for purchases in products:
        if (t := trend(purchases)) is not None:
            weight = spent(purchases)
            then += weight
            now += weight * t.last / t.first
            compared += 1
    return (round((now / then - 1) * 100, 1), compared) if then else None
