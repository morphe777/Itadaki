"""What the invoices say of the spending and of the prices (R-SPEND). Deterministic, no AI (D-03)."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any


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


# ---------------------------------------------------------------- compared with what (R-SPEND-04)

ENOUGH = 4  # weeks: with fewer of them, no average and nothing compared with it


def average(paid: Sequence[float]) -> float | None:
    """R-SPEND-04: what a week with an order costs. Two orders of the same week are one amount."""
    return round(sum(paid) / len(paid), 2) if len(paid) >= ENOUGH else None


def whole_month(first: date, known_from: date, today: date) -> bool:
    """R-SPEND-04: a month counts in the average once it is over, and when its first days are known too."""
    following = (first + timedelta(days=31)).replace(day=1)
    return known_from <= first and following <= today


STEADY = 1.0  # %: less than that is not a price that moves
RISES = 3
FALLS = 1
DAYS = 3  # different days of purchase


def movers(products: dict[int, Sequence[Purchase]]) -> list[int]:
    """R-SPEND-05: the strongest rises, then the strongest fall, among what is bought often enough."""
    moved = [
        (t.percent, k)
        for k, rows in products.items()
        if len({p.day for p in rows}) >= DAYS and (t := trend(rows)) is not None and abs(t.percent) >= STEADY
    ]
    rises = sorted((x for x in moved if x[0] > 0), key=lambda x: (-x[0], x[1]))[:RISES]
    falls = sorted(x for x in moved if x[0] < 0)[:FALLS]
    return [k for _, k in (*rises, *falls)]


def quality(spent_by_grade: Iterable[tuple[str, float]]) -> dict[str, Any] | None:
    """R-SPEND-06: the share of each Nutri-Score in what is spent on the food that has one, in %, and on how many
    products. None: nothing has a score."""
    rows = [(g, x) for g, x in spent_by_grade if g and x > 0]
    total = sum(x for _, x in rows)
    if not total:
        return None
    shares = {g: round(sum(x for y, x in rows if y == g) / total * 100, 1) for g in "abcde"}
    return {"shares": shares, "products": len(rows)}


# ---------------------------------------------------------------- what a meal costs (R-SPEND-07)

MEALS_FROM = date(2026, 12, 22)  # the first week whose menu says who ate: nothing is worked out before


@dataclass(frozen=True)
class Eaten:
    """A meal of a week that is over. later: people more, who eat what is left of it."""

    guests: int
    later: int = 0
    counted: bool = True  # planned at home, with a dish, and made
    leftovers: bool = False  # what is eaten is what was left of another meal


def eaten(meals: Sequence[Eaten]) -> tuple[int, int]:
    """R-SPEND-07: meals and people served. A meal of leftovers counts for the people not counted yet with the dish it
    comes from."""
    dishes = [m for m in meals if m.counted and not m.leftovers]
    later = sum(m.later for m in dishes)
    left = [m for m in meals if m.leftovers]
    more = max(0, sum(m.guests for m in left) - later)
    return len(dishes) + len(left), sum(m.guests for m in dishes) + later + more


def food(paid: float, aisles: dict[str, float], other: Iterable[str]) -> float:
    """R-SPEND-07: the part of an order that is eaten: every aisle but `other`; the discounts are shared out."""
    total, kept = sum(aisles.values()), set(other)
    return paid * sum(x for name, x in aisles.items() if name not in kept) / total if total else 0.0


def meal_average(weeks: Sequence[tuple[float, int]]) -> float | None:
    """R-SPEND-07: all that is spent on all that is served, not the average of the weeks: food bought ahead one Saturday
    weighs less."""
    served = sum(n for _, n in weeks)
    return round(sum(x for x, _ in weeks) / served, 2) if len(weeks) >= ENOUGH and served else None


# ---------------------------------------------------------------- the same need for less (R-SPEND-08)

RECENT = timedelta(days=183)
GAP = 0.10


@dataclass(frozen=True)
class Priced:
    product_id: int
    price: float  # by the kilo, the litre or the piece
    unit: str
    nutriscore: str = ""


def cheaper(now: Priced, others: Sequence[Priced]) -> Priced | None:
    """R-SPEND-08: the least dear for the same need: at least 10 % less, and a Nutri-Score that is not worse."""

    def as_good(x: Priced) -> bool:
        return not now.nutriscore or (x.nutriscore != "" and x.nutriscore <= now.nutriscore)

    fit = [x for x in others if x.unit == now.unit and x.product_id != now.product_id and as_good(x)]
    best = min(fit, key=lambda x: (x.price, x.product_id), default=None)
    return best if best is not None and best.price <= now.price * (1 - GAP) else None
