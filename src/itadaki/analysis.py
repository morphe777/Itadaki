"""The « Analysis » page: what the invoices already read say of the spending (R-SPEND)."""

from __future__ import annotations

import re
from collections.abc import Sequence
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from itadaki import photos, products, services
from itadaki.domain import ingredients, spending, stock
from itadaki.domain import products as rules
from itadaki.domain.config import AppConfig
from itadaki.domain.spending import Eaten, Priced, Purchase
from itadaki.domain.week import align_week_start, slot_guests, today_paris, week_going_on
from itadaki.models import Product, ProductOffer, ProductPrice, Slot, StoreInvoice, Week

_LEFTOVERS = re.compile(r"\b(restes?|leftovers?)\b")


def view(db: Session, cfg: AppConfig, now: datetime, days: int | None) -> dict[str, Any]:
    """R-SPEND-01: weeks, months, aisles and products of the last days, by whole weeks (None = everything)."""
    today = today_paris(now)
    since = align_week_start(today - timedelta(days=days), cfg.week_start_day) if days else None
    start = since or date.min
    orders = db.scalars(
        select(StoreInvoice).where(StoreInvoice.day >= start).order_by(StoreInvoice.day, StoreInvoice.id)
    ).all()
    bought: dict[int, list[Purchase]] = {}
    known: dict[int, Product] = {}
    aisle_of: dict[int, str] = {}
    lines: dict[int, list[Purchase]] = {}  # by order
    for p, x in db.execute(
        select(Product, ProductPrice)
        .join(ProductOffer, ProductOffer.product_id == Product.id)
        .join(ProductPrice, ProductPrice.offer_id == ProductOffer.id)
        .where(ProductPrice.invoice_id.is_not(None), ProductPrice.bought > 0, ProductPrice.day >= start)
        .order_by(ProductPrice.day, ProductPrice.id)
    ):
        known[p.id] = p
        aisle_of[p.id] = rules.aisle(p.section, cfg.shopping_categories) or p.section
        bought.setdefault(p.id, []).append(Purchase(p.id, x.day, x.bought, x.price, x.grams))
        lines.setdefault(x.invoice_id or 0, []).append(bought[p.id][-1])

    def together(some: Sequence[StoreInvoice]) -> dict[str, Any]:
        aisles: dict[str, float] = {}
        of: dict[int, list[Purchase]] = {}
        for x in (x for o in some for x in lines.get(o.id, [])):
            aisle = aisle_of[x.product_id]
            aisles[aisle] = aisles.get(aisle, 0) + x.price * x.count
            of.setdefault(x.product_id, []).append(x)
        paid = round(sum(o.paid for o in some), 2)
        rows: list[dict[str, Any]] = [
            {"name": n, "spent": round(a, 2)} for n, a in sorted(aisles.items(), key=lambda x: (-x[1], x[0]))
        ]
        return {
            "paid": paid,
            "orders": [{"id": o.id, "day": o.day, "paid": o.paid} for o in some],
            "aisles": rows,
            "bought": [{"id": k, "bought": sum(x.count for x in v), "spent": spending.spent(v)} for k, v in of.items()],
            "rest": round(paid - sum(r["spent"] for r in rows), 2),  # bags, fees and discounts: not in the lines kept
        }

    by_week: dict[date, list[StoreInvoice]] = {}
    by_month: dict[date, list[StoreInvoice]] = {}
    for o in orders:
        by_week.setdefault(align_week_start(o.day, cfg.week_start_day), []).append(o)
        by_month.setdefault(o.day.replace(day=1), []).append(o)
    weeks = [{"start": k, **together(v)} for k, v in by_week.items()]
    first = db.scalar(select(func.min(StoreInvoice.day)))
    known_from = max(start, align_week_start(first, cfg.week_start_day)) if first else today
    months: list[dict[str, Any]] = [
        {"start": k, "whole": spending.whole_month(k, known_from, today), **together(v)} for k, v in by_month.items()
    ]
    whole = [m["paid"] for m in months if m["whole"]]
    rows = []
    for k, purchases in bought.items():
        p, t = known[k], spending.trend(purchases)
        rows.append(
            {
                "id": p.id,
                "name": p.name,
                "brand": p.brand,
                "section": aisle_of[k],
                "photo_url": photos.url_of(p.photo),
                "bought": sum(x.count for x in purchases),
                "spent": spending.spent(purchases),
                "last": _last(purchases),
                "price": t and {"first": t.first, "last": t.last, "unit": t.unit, "percent": t.percent},
            }
        )
    found = spending.inflation(list(bought.values()))
    everything = together(orders)
    del everything["bought"]  # in `products`
    return {
        "since": since,
        **everything,
        "weeks": weeks,
        "months": months,
        # R-SPEND-04: null = too few of them to compare
        "average": {
            "week": spending.average([w["paid"] for w in weeks]),
            "month": round(sum(whole) / len(whole), 2) if len(whole) > 1 else None,
        },
        "meals": _meals(db, cfg, now, weeks),
        "inflation": None if found is None else {"percent": found[0], "products": found[1]},
        "products": sorted(rows, key=lambda r: -float(str(r["spent"]))),
        "movers": spending.movers(dict(bought)),
        "quality": spending.quality(
            (known[k].facts.get("nutriscore", ""), spending.spent(v))
            for k, v in bought.items()
            if not stock.household(aisle_of[k])
        ),
        "cheaper": cheaper(db, cfg, today),
    }


def _last(purchases: list[Purchase]) -> dict[str, Any]:
    x = purchases[-1]
    return {"price": round(x.price * 1000 / x.grams, 2) if x.grams else x.price, "unit": "kg" if x.grams else ""}


# ---------------------------------------------------------------- what a meal costs (R-SPEND-07)


def _eaten(cfg: AppConfig, s: Slot) -> Eaten:
    skipped = s.rating == "skipped" or not s.covered
    if not skipped and _LEFTOVERS.search(ingredients.fold(s.off_track or s.fixed)):
        return Eaten(slot_guests(cfg, s.day, s.meal, s.guests), leftovers=True)
    dish = not s.off_track and bool(s.fixed or s.proposal_id)
    return Eaten(slot_guests(cfg, s.day, s.meal, s.guests), services.leftovers_for(s), counted=dish and not skipped)


def _meals(db: Session, cfg: AppConfig, now: datetime, weeks: list[dict[str, Any]]) -> dict[str, Any]:
    """The weeks that are over, with a menu and an order."""
    over = week_going_on(now, cfg.week_start_day, cfg.week_start_meal)
    asked = {w["start"]: w for w in weeks if spending.MEALS_FROM <= w["start"] < over}
    out: list[dict[str, Any]] = []
    for week in db.scalars(
        select(Week).where(Week.start_date.in_(asked)).order_by(Week.start_date).options(selectinload(Week.slots))
    ):
        meals, served = spending.eaten([_eaten(cfg, s) for s in week.slots])
        w = asked[week.start_date]
        aisles = {a["name"]: a["spent"] for a in w["aisles"]}
        food = round(spending.food(w["paid"], aisles, [a for a in aisles if stock.household(a)]), 2)
        if served and food:
            cost = round(food / served, 2)
            out.append({"start": week.start_date, "food": food, "meals": meals, "served": served, "cost": cost})
    return {"weeks": out, "average": spending.meal_average([(w["food"], w["served"]) for w in out])}


# ---------------------------------------------------------------- the same need for less (R-SPEND-08)


def cheaper(db: Session, cfg: AppConfig, today: date) -> list[dict[str, Any]]:
    """For each ingredient, then for each group no ingredient has: what is taken now, and what would do for less.
    `needs`: what « Prefer » sends to PUT /api/ingredients, the products as they are now."""
    everything = {p.id: p for p in products.every(db)}
    often = products.Often(db, list(everything.values()))
    links = products.links_by_key(db)
    names = products.ingredient_names(db, cfg)
    prices = {k: x for k, p in everything.items() if (x := _priced(p, today)) is not None}
    pairs: dict[tuple[int, int], dict[str, Any]] = {}

    def look(name: str, first: list[Product], pool: list[Product]) -> None:
        """first: the preferred one first."""
        usable = [p.id for p in pool if p.id in prices]
        same: dict[str, list[float]] = {}
        for k in usable:
            same.setdefault(prices[k].unit, []).append(prices[k].price)
        sure = [k for k in usable if everything[k].checks or not _doubtful(prices[k], same[prices[k].unit])]
        now = next((p.id for p in first if p.id in sure), None)
        best = spending.cheaper(prices[now], [prices[k] for k in sure]) if now is not None else None
        if now is None or best is None:
            return
        need = {"name": name, "product_ids": [p.id for p in first]}
        if (pair := pairs.get((now, best.product_id))) is not None:
            pair["needs"].append(need)
            return
        pairs[now, best.product_id] = {
            "needs": [need],
            "now": _side(everything[now], prices[now]),
            "best": _side(everything[best.product_id], best),
            "percent": round((best.price / prices[now].price - 1) * 100, 1),
        }

    linked: set[int] = set()
    for key, some in links.items():
        first = [everything[x.product_id] for x in some]
        pool = {p.id: p for one in first for p in often.pool(one)}
        linked |= pool.keys()
        look(names[key]["name"] if key in names else key, first, list(pool.values()))
    for members in often.members.values():
        group = members[0].group
        if group is not None and not linked & {p.id for p in members}:
            look(group.name, sorted(members, key=lambda p: _paid_on(p), reverse=True), members)
    return sorted(pairs.values(), key=lambda x: (x["percent"], x["needs"][0]["name"]))


def _paid(p: Product) -> ProductPrice | None:
    rows = [x for o in p.offers for x in o.prices if x.bought > 0]
    return max(rows, key=lambda x: (x.day, x.id), default=None)


def _paid_on(p: Product) -> date:
    x = _paid(p)
    return x.day if x else date.min


def _priced(p: Product, today: date) -> Priced | None:
    """Its last price paid, by the kilo, the litre or the piece; None: too old, refused, or never to be replaced."""
    x = _paid(p)
    if x is None or x.day < today - spending.RECENT or p.alone or p.status == rules.REJECTED:
        return None
    per = rules.per_unit(x.price, x.grams, "g") if x.grams else rules.per_unit(x.price, p.amount, p.amount_unit)
    return Priced(p.id, per[0], per[1], p.facts.get("nutriscore", "")) if per else None


def _doubtful(x: Priced, same: list[float]) -> bool:
    others = list(same)
    others.remove(x.price)
    return rules.doubtful(x.price, others)


def _side(p: Product, x: Priced) -> dict[str, Any]:
    return {
        "id": p.id,
        "name": p.name,
        "brand": p.brand,
        "price": x.price,
        "unit": x.unit,
        "nutriscore": x.nutriscore,
    }
