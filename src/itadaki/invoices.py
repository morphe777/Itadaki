"""The invoices already read, and what came of each time they were fetched (R-INV-03)."""

from __future__ import annotations

from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from itadaki.domain import products as rules
from itadaki.domain.config import AppConfig
from itadaki.models import InvoiceRetrieval, Product, ProductOffer, ProductPrice, StoreInvoice
from itadaki.services import not_found


class Refusal(BaseModel):
    """name: the file or the number in its link, when the invoice itself could not say who it is."""

    reason: Literal["total", "format", "pdf", "size", "other"]
    name: str = Field(default="", max_length=200)
    number: str = Field(default="", max_length=40)
    day: date | None = None
    read: float | None = None  # what the lines add up to
    printed: float | None = None  # what the invoice says


def keep(db: Session, store_id: str, source: str, added: int, known: int, refused: list[Refusal]) -> None:
    rows = [r.model_dump(mode="json") for r in refused]
    db.add(InvoiceRetrieval(store_id=store_id, source=source, added=added, known=known, refused=rows))
    db.flush()


def still_refused(retrievals: list[InvoiceRetrieval], read: set[tuple[str, str]]) -> list[dict[str, Any]]:
    """The last refusal of each invoice not read since. Those without a number cannot be followed: only the ones of the
    last time are said. retrievals: the last one first."""
    out: dict[tuple[str, str], dict[str, Any]] = {}
    for n, r in enumerate(retrievals):
        for k, x in enumerate(r.refused):
            key = (r.store_id, x["number"] or f"? {k}")
            if key in out or (r.store_id, x["number"]) in read or (n and not x["number"]):
                continue
            out[key] = {**x, "at": r.at}
    return list(out.values())


def view(db: Session, cfg: AppConfig) -> dict[str, Any]:
    invoices = db.scalars(select(StoreInvoice).order_by(StoreInvoice.day.desc(), StoreInvoice.id.desc())).all()
    retrievals = list(db.scalars(select(InvoiceRetrieval).order_by(InvoiceRetrieval.id.desc())))
    last = retrievals[0] if retrievals else None
    return {
        "invoices": [_dict(cfg, x) for x in invoices],
        "last": last
        and {
            "at": last.at,
            "source": last.source,
            "added": last.added,
            "known": last.known,
            "refused": len(last.refused),
        },
        "refused": still_refused(retrievals, {(x.store_id, x.number) for x in invoices}),
    }


def _dict(cfg: AppConfig, x: StoreInvoice) -> dict[str, Any]:
    store = cfg.store(x.store_id)
    return {
        "id": x.id,
        "number": x.number,
        "day": x.day,
        "store_id": x.store_id,
        "store": store.name if store else x.store_id,
        "paid": x.paid,
        "read_at": x.created_at,
    }


def one(db: Session, cfg: AppConfig, invoice_id: int) -> dict[str, Any]:
    """An invoice with its lines, as they were read. `rest`: bags, fees and discounts, not in the lines kept."""
    x = db.get(StoreInvoice, invoice_id)
    if x is None:
        raise not_found("invoice")
    lines: list[dict[str, Any]] = [
        {
            "product_id": p.id,
            "name": p.name,
            "brand": p.brand,
            "section": rules.aisle(p.section, cfg.shopping_categories) or p.section,
            "bought": price.bought,
            "price": price.price,
            "grams": price.grams,
            "spent": round(price.price * price.bought, 2),
        }
        for p, price in db.execute(
            select(Product, ProductPrice)
            .join(ProductOffer, ProductOffer.product_id == Product.id)
            .join(ProductPrice, ProductPrice.offer_id == ProductOffer.id)
            .where(ProductPrice.invoice_id == invoice_id)
            .order_by(ProductPrice.id)
        )
    ]
    return _dict(cfg, x) | {"lines": lines, "rest": round(x.paid - sum(n["spent"] for n in lines), 2)}
