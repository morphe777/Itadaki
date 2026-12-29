"""The « Analysis » page: what the invoices already read say of the spending (R-SPEND)."""

from __future__ import annotations

from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from itadaki import photos
from itadaki.domain import products as rules
from itadaki.domain import spending
from itadaki.domain.config import AppConfig
from itadaki.domain.spending import Purchase
from itadaki.models import Product, ProductOffer, ProductPrice, StoreInvoice


def view(db: Session, cfg: AppConfig, since: date | None) -> dict[str, Any]:
    """R-SPEND-01: orders, aisles and products since a day (None = everything)."""
    start = since or date.min
    orders = db.scalars(
        select(StoreInvoice).where(StoreInvoice.day >= start).order_by(StoreInvoice.day, StoreInvoice.id)
    ).all()
    bought: dict[int, list[Purchase]] = {}
    products: dict[int, Product] = {}
    for p, x in db.execute(
        select(Product, ProductPrice)
        .join(ProductOffer, ProductOffer.product_id == Product.id)
        .join(ProductPrice, ProductPrice.offer_id == ProductOffer.id)
        .where(ProductPrice.invoice_id.is_not(None), ProductPrice.bought > 0, ProductPrice.day >= start)
        .order_by(ProductPrice.day, ProductPrice.id)
    ):
        products[p.id] = p
        bought.setdefault(p.id, []).append(Purchase(p.id, x.day, x.bought, x.price, x.grams))
    aisles: dict[str, float] = {}
    rows = []
    for k, purchases in bought.items():
        p = products[k]
        aisle = rules.aisle(p.section, cfg.shopping_categories) or p.section
        amount = spending.spent(purchases)
        aisles[aisle] = aisles.get(aisle, 0) + amount
        t = spending.trend(purchases)
        rows.append(
            {
                "id": p.id,
                "name": p.name,
                "brand": p.brand,
                "section": aisle,
                "photo_url": photos.url_of(p.photo),
                "bought": sum(x.count for x in purchases),
                "spent": amount,
                "price": None
                if t is None
                else {"first": t.first, "last": t.last, "unit": t.unit, "percent": t.percent},
            }
        )
    paid = round(sum(o.paid for o in orders), 2)
    found = spending.inflation(list(bought.values()))
    return {
        "since": since,
        "paid": paid,
        "average": round(paid / len(orders), 2) if orders else None,
        "orders": [{"id": o.id, "day": o.day, "paid": o.paid} for o in orders],
        "aisles": [{"name": n, "spent": round(a, 2)} for n, a in sorted(aisles.items(), key=lambda x: (-x[1], x[0]))],
        "rest": round(paid - sum(aisles.values()), 2),  # bags, fees and discounts: not in the lines kept
        "inflation": None if found is None else {"percent": found[0], "products": found[1]},
        "products": sorted(rows, key=lambda r: -float(str(r["spent"]))),
    }
