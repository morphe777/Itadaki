"""Products, their stores and prices, their links with the ingredients (R-PROD, R-INV, R-LINK, R-ORDER)."""

from __future__ import annotations

import io
import math
import re
from datetime import date, datetime, timedelta
from typing import Any, Literal

from fastapi import HTTPException
from pypdf import PdfReader
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from itadaki import openfoodfacts, photos, shops
from itadaki.domain import ingredients, invoice, shopping, stock
from itadaki.domain import products as rules
from itadaki.domain.config import AppConfig, Store
from itadaki.domain.week import align_week_start, today_paris
from itadaki.models import (
    Component,
    ComponentIngredient,
    IngredientInfo,
    Product,
    ProductAudit,
    ProductCheck,
    ProductGroup,
    ProductLink,
    ProductOffer,
    ProductPrice,
    Recipe,
    RecipeIngredient,
    ShoppingItem,
    StockAnswer,
    StoreInvoice,
    Week,
)
from itadaki.openfoodfacts import Busy
from itadaki.services import delete_shopping_item, get_config, get_or_create_week, not_found

__all__ = ["Busy", "Product"]

MAX_INVOICE = 5 * 1024 * 1024
FACTS_DAYS = 30  # R-FOOD-01: read again after
CHECKS = 2  # R-CLEAN-02: reviews a card must pass, then it is left alone until it changes
CHECK_AGAIN = timedelta(weeks=4)
SECTIONS = {
    "P.L.S.": "Frais",
    "EPICERIE": "Épicerie",
    "FRUITS ET LEGUMES": "Fruits et légumes",
    "BOISSONS": "Boissons",
    "PARFUMERIE HYGIENE": "Hygiène",
    "BOUCHERIE VOLAILLE": "Viande",
    "POISSONNERIE": "Poisson",
    "DROGUERIE": "Maison",
    "CONFORT DE LA MAISON": "Maison",
    "CHARCUT.TRAITEUR": "Charcuterie, traiteur",
}
CARD = ("name", "brand", "section", "amount", "amount_unit")  # what a review reads and may correct (R-CLEAN-01)


def load(db: Session, product_id: int) -> Product:
    p = db.get(Product, product_id)
    if p is None:
        raise not_found("product")
    return p


def every(db: Session) -> list[Product]:
    return list(
        db.scalars(
            select(Product)
            .options(selectinload(Product.offers).selectinload(ProductOffer.prices), selectinload(Product.group))
            .order_by(Product.id)
        )
    )


# ---------------------------------------------------------------- one product


def last_price(o: ProductOffer) -> ProductPrice | None:
    """R-PROD-02: the last one, by its date."""
    return o.prices[-1] if o.prices else None


def bought(p: Product) -> int:
    return sum(x.bought for o in p.offers for x in o.prices)


def is_bio(p: Product) -> bool:
    return bool(p.facts.get("bio")) or rules.is_bio(p.name, p.brand)


def item_of(p: Product) -> rules.Item:
    return rules.Item(p.name, p.brand, p.ean or "", p.amount, p.amount_unit, is_bio(p))


def scores(facts: dict[str, Any]) -> dict[str, Any]:
    nutri, nova = facts.get("nutriscore", ""), facts.get("nova")
    return {
        "nutriscore": nutri,
        "nova": nova,
        "green": facts.get("green", ""),
        "health": rules.health(nutri, nova),
        "additives": facts.get("additives", []),
        "composition": facts.get("composition", ""),
        "nutriments": facts.get("nutriments", {}),
        "image": facts.get("image", ""),
    }


def per_unit_dict(price: float | None, amount: float | None, unit: str) -> dict[str, Any] | None:
    per = rules.per_unit(price, amount, unit)
    return {"price": per[0], "unit": per[1]} if per else None


def offer_dict(p: Product, o: ProductOffer) -> dict[str, Any]:
    last = last_price(o)
    return {
        "store_id": o.store_id,
        "ref": o.ref,
        "url": o.url,
        "price": last.price if last else None,
        "day": last.day if last else None,
        "per_unit": per_unit_dict(last.price if last else None, p.amount, p.amount_unit),
        "prices": [{"day": x.day, "price": x.price, "source": x.source, "bought": x.bought} for x in o.prices],
    }


def review_dict(p: Product, aisles: list[str]) -> dict[str, Any] | None:
    """R-CLEAN-01: the proposal waiting for the user, against the product as it is now."""
    if p.status == rules.REJECTED or not p.review:
        return None
    new = {k: p.review["changes"].get(k, v) for k, v in _card_of(p, aisles).items()}
    return {"new": new, "changed": bool(p.review["changes"]), "reason": p.review["reason"]}


def _card_of(p: Product, aisles: list[str]) -> dict[str, Any]:
    return {k: getattr(p, k) for k in CARD} | {"section": rules.aisle(p.section, aisles)}


def product_dict(
    p: Product,
    links: dict[int, list[str]],
    verdicts: dict[int, str],
    aisles: list[str],
    due: set[int],
    often: Often,
    checks: dict[int, list[dict[str, Any]]],
) -> dict[str, Any]:
    days = [x.day for o in p.offers for x in o.prices if x.bought]
    return {
        "id": p.id,
        "ean": p.ean,
        "name": p.name,
        "brand": p.brand,
        "section": rules.aisle(p.section, aisles),
        "amount": p.amount,
        "amount_unit": p.amount_unit,
        "status": p.status,
        "reject_reason": p.reject_reason,
        "remarks": p.remarks,
        "source": p.source,
        "bio": is_bio(p),
        **scores(p.facts),
        "photo_url": photos.url_of(p.photo),
        "facts_at": p.facts_at,
        "known": bool(p.facts),
        "bought": bought(p),
        "last_bought": max(days) if days else None,
        "offers": [offer_dict(p, o) for o in p.offers],
        "ingredients": links.get(p.id, []),
        "audit": verdicts.get(p.id, ""),
        "review": review_dict(p, aisles),
        "to_review": p.id in due,
        "checks": checks.get(p.id, []),  # R-CLEAN-02, the last one first
        "group": p.group.name if p.group else "",  # R-LAST-07
        "alone": p.alone,
        "every": often.written(p),
        "rhythm": often.rhythm(p),
        "created_at": p.created_at,
    }


def _context(db: Session, now: datetime) -> tuple[Any, ...]:
    links: dict[int, list[str]] = {}
    for link in db.scalars(select(ProductLink).order_by(ProductLink.name_key)):
        links.setdefault(link.product_id, []).append(link.name_key)
    verdicts = {
        a.product_id: a.verdict if not a.decision else "" for a in db.scalars(select(ProductAudit).order_by("id"))
    }
    checks: dict[int, list[dict[str, Any]]] = {}
    for c in db.scalars(select(ProductCheck).order_by(ProductCheck.id.desc())):
        fields = ("created_at", "result", "reason", "changes", "sources", "decision")
        checks.setdefault(c.product_id, []).append({k: getattr(c, k) for k in fields})
    aisles = get_config(db).shopping_categories
    return links, verdicts, aisles, {p.id for p in to_review(db, now)}, Often(db), checks


def list_dicts(db: Session, now: datetime) -> list[dict[str, Any]]:
    context = _context(db, now)
    return [product_dict(p, *context) for p in every(db)]


def one_dict(db: Session, p: Product, now: datetime) -> dict[str, Any]:
    return product_dict(p, *_context(db, now))


# ---------------------------------------------------------------- how often it is bought (R-LAST-07)


class Often:
    """The products bought for the same need count together, unless one of them is out of its group."""

    def __init__(self, db: Session, products: list[Product] | None = None) -> None:
        self.products = products if products is not None else every(db)
        self.members: dict[int, list[Product]] = {}
        for p in self.products:
            if p.group_id is not None and not p.alone:
                self.members.setdefault(p.group_id, []).append(p)

    def pool(self, p: Product) -> list[Product]:
        return self.members.get(p.group_id or 0, [p]) if not p.alone else [p]

    @staticmethod
    def written(p: Product) -> int | None:
        """The days written by hand, for the group or for the product that counts alone."""
        return p.every if p.alone or p.group is None else p.group.every

    def rhythm(self, p: Product) -> int | None:
        return stock.rhythm(purchases(self.pool(p)))

    def holds(self, p: Product | None, aisle: str, name: str, others: list[Product] | None = None) -> timedelta:
        """R-LAST-06: how long « some is left » holds: how often it is bought, else its aisle."""
        if p is not None:
            days = self.written(p) or stock.rhythm(purchases(others or self.pool(p)))
            if days:
                return timedelta(days=days)
        return stock.holds(aisle, name)


def purchases(products: list[Product], before: date | None = None) -> list[tuple[date, float]]:
    """R-LAST-02: what the invoices say was bought, in weight or volume when it is known for every product, else in
    packs."""
    rows = [
        (x.day, x.bought, shopping.to_base(p.amount, p.amount_unit))
        for p in products
        for o in p.offers
        for x in o.prices
        if x.bought > 0 and (before is None or x.day < before)
    ]
    same = len({unit for _, _, (_, unit) in rows}) == 1 and all(size for _, _, (size, _) in rows)
    return [(day, n * (size if same and size else 1)) for day, n, (size, _) in rows]


def group_named(db: Session, name: str) -> ProductGroup | None:
    """The group of this name, made when it does not exist; None without a name."""
    name = " ".join(name.split())[:80]
    key = ingredients.key(name)[:80]
    if not key:
        return None
    group = db.scalar(select(ProductGroup).where(ProductGroup.name_key == key))
    if group is None:
        group = ProductGroup(name=name, name_key=key)
        db.add(group)
        db.flush()
    return group


def set_often(db: Session, p: Product, data: dict[str, Any]) -> None:
    """R-LAST-07: only what is given changes: its group, whether it counts alone, the days written by hand."""
    if "group" in data:
        p.group, p.grouped = group_named(db, data["group"]), True
    if "alone" in data:
        p.alone = data["alone"]
    if "every" in data:
        if p.alone or p.group is None:
            p.every = data["every"]
        else:
            p.group.every = data["every"]
    db.flush()
    for g in db.scalars(
        select(ProductGroup).where(~select(Product.id).where(Product.group_id == ProductGroup.id).exists())
    ):
        db.delete(g)


def apply(db: Session, p: Product, data: dict[str, Any]) -> Product:
    ean = (data.get("ean") or "").strip() or None
    if ean and not rules.valid_ean(ean):
        raise HTTPException(422, "this barcode is wrong: a figure is missing or mistyped")
    if ean and db.scalar(select(Product.id).where(Product.ean == ean, Product.id != (p.id or 0))) is not None:
        raise HTTPException(409, "a product already has this barcode")
    if ean != p.ean:
        p.facts, p.facts_at = {}, None  # another product: what was read is no longer true
    aisles = get_config(db).shopping_categories
    if data.get("section"):
        data = {**data, "section": rules.aisle(data["section"], aisles)}
        if not data["section"]:
            raise HTTPException(422, "this aisle is not in the list of Administration")
    elif not rules.aisle(p.section or "", aisles):
        data = {**data, "section": p.section or ""}  # still to be classified: its former aisle may join the list
    before = (p.ean, *(getattr(p, k) for k in CARD))
    p.ean = ean
    for field in (*CARD, "status", "reject_reason", "remarks"):
        if field in data:
            setattr(p, field, data[field])
    if before != (p.ean, *(getattr(p, k) for k in CARD)):
        p.review, p.reviewed_at, p.checks = {}, None, 0  # R-CLEAN-01: written about the former card
    if p.status != rules.REJECTED:
        p.reject_reason = ""
    return p


def set_status(db: Session, ids: list[int], status: str) -> int:
    """R-PROD-04: the same judgement on several products."""
    rows = db.scalars(select(Product).where(Product.id.in_(ids))).all()
    if len(rows) != len(set(ids)):
        raise not_found("product")
    for p in rows:
        p.status = status
        if status != rules.REJECTED:
            p.reject_reason = ""
    db.flush()
    return len(rows)


def use_facts(p: Product, facts: dict[str, Any] | None, now: datetime) -> None:
    """R-FOOD-01: kept with the product; they complete it, never overwrite what is written on it."""
    p.facts_at = now
    if facts is None:
        return
    if not p.facts:
        p.reviewed_at = None  # R-CLEAN-01: something new to compare the card with
    p.facts = {k: v for k, v in facts.items() if k not in ("ean", "scans")}
    p.name = p.name or facts["name"]
    p.brand = p.brand or facts["brand"]
    if p.amount is None and facts["amount"]:
        p.amount, p.amount_unit = facts["amount"], facts["amount_unit"]
        p.reviewed_at, p.checks = None, 0


def _compact(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", shopping.normalize_name(text))


def stores_of(facts: dict[str, Any], stores: list[Store]) -> list[Store]:
    """The stores of the app among those where people saw the product (« carrefour-market » is Carrefour)."""
    seen = [_compact(x) for x in facts["stores"]]
    return [s for s in stores if s.enabled and any(x.startswith(_compact(s.name)) for x in seen)]


def add_from_facts(db: Session, facts: dict[str, Any], cfg: AppConfig, source: str, now: datetime) -> Product:
    """The product of this barcode, created from Open Food Facts when it is not in the base."""
    p = db.scalar(select(Product).where(Product.ean == facts["ean"]))
    if p is not None:
        return p
    p = Product(ean=facts["ean"], name=facts["name"], brand=facts["brand"], source=source, facts={}, offers=[])
    use_facts(p, facts, now)
    for s in stores_of(facts, cfg.stores):
        offer_of(p, s.id)
    db.add(p)
    db.flush()
    return p


def to_read(db: Session, now: datetime, limit: int) -> list[tuple[int, str]]:
    """R-FOOD-01: products never asked to Open Food Facts first, then the oldest readings."""
    old = now - timedelta(days=FACTS_DAYS)
    rows = db.execute(
        select(Product.id, Product.ean)
        .where(Product.ean.is_not(None), (Product.facts_at.is_(None)) | (Product.facts_at < old))
        .order_by(Product.facts_at.is_not(None), Product.facts_at, Product.id)
        .limit(limit)
    )
    return [(i, e) for i, e in rows if e]


# ---------------------------------------------------------------- stores and prices


def offer_of(p: Product, store_id: str) -> ProductOffer:
    o = next((x for x in p.offers if x.store_id == store_id), None)
    if o is None:
        o = ProductOffer(store_id=store_id, prices=[], url="", ref="")
        p.offers.append(o)
    return o


def add_price(
    o: ProductOffer,
    day: date,
    price: float,
    source: str,
    count: int = 0,
    invoice_id: int | None = None,
    grams: float | None = None,
) -> None:
    """One price a day typed or read on a page (the last one is right); those of the invoices are all kept."""
    if source != "invoice":
        o.prices = [x for x in o.prices if not (x.day == day and x.source != "invoice")]
    o.prices.append(
        ProductPrice(day=day, price=round(price, 2), source=source, bought=count, invoice_id=invoice_id, grams=grams)
    )
    o.prices.sort(key=lambda x: (x.day, x.id or 10**9))


def store_or_404(cfg: AppConfig, store_id: str) -> Store:
    s = cfg.store(store_id)
    if s is None:
        raise not_found("store")
    return s


class InvoiceRefused(HTTPException):
    """R-INV-03: said in `detail`, as every refusal; `about` holds what a program needs to tell the user which one."""

    def __init__(self, message: str, reason: str, status: int = 422, **about: str | float) -> None:
        super().__init__(status, message)
        self.about: dict[str, str | float] = {"reason": reason, **about}


def read_invoice(data: bytes) -> invoice.Invoice:
    if len(data) > MAX_INVOICE:
        raise InvoiceRefused("file too large (5 MB at most)", "size", 413)
    try:
        pages = [p.extract_text(extraction_mode="layout") for p in PdfReader(io.BytesIO(data)).pages[:60]]
    except Exception as exc:
        raise InvoiceRefused("this file is not a readable PDF", "pdf") from exc
    try:
        return invoice.parse("\n\f\n".join(pages))
    except invoice.InvoiceError as exc:
        raise InvoiceRefused(str(exc), exc.reason, 422, **exc.about) from exc


def _add_weights(db: Session, invoice_id: int, inv: invoice.Invoice) -> None:
    weights = {(x.ean, round(x.price, 2)): x.grams for x in inv.lines if x.grams}
    for price, ean in db.execute(
        select(ProductPrice, Product.ean)
        .join(ProductOffer, ProductOffer.id == ProductPrice.offer_id)
        .join(Product, Product.id == ProductOffer.product_id)
        .where(ProductPrice.invoice_id == invoice_id, ProductPrice.grams.is_(None))
    ):
        price.grams = weights.get((ean or "", price.price))


def import_invoice(db: Session, store: Store, inv: invoice.Invoice) -> dict[str, Any]:
    """R-INV-01: products created or completed, one dated price each. The same invoice twice changes nothing, but the
    weights (R-SPEND-02): those read before 1.0.3 have none."""
    known_id = db.scalar(
        select(StoreInvoice.id).where(StoreInvoice.store_id == store.id, StoreInvoice.number == inv.number)
    )
    if known_id is not None:
        _add_weights(db, known_id, inv)
        return {"number": inv.number, "day": inv.day, "known": True, "products": 0, "created": 0}
    row = StoreInvoice(store_id=store.id, number=inv.number, day=inv.day, paid=inv.paid)
    db.add(row)
    db.flush()
    created = 0
    known = {p.ean: p for p in every(db) if p.ean}
    aisles = get_config(db).shopping_categories
    for line in inv.lines:
        section = SECTIONS.get(line.section, line.section.capitalize())
        p = known.get(line.ean)
        if p is None:
            name, brand = invoice.split_brand(line.label)
            p = Product(
                ean=line.ean,
                name=name[:200],
                brand=brand[:120],
                section=section,
                source="invoice",
                facts={},
                offers=[],
            )
            db.add(p)
            known[line.ean] = p
            created += 1
        if section and not rules.aisle(p.section, aisles):
            p.section = section
        if p.amount is None and line.grams:
            p.amount, p.amount_unit = line.grams, "g"
        add_price(offer_of(p, store.id), inv.day, line.price, "invoice", line.delivered, row.id, line.grams)
    db.flush()
    return {
        "number": inv.number,
        "day": inv.day,
        "known": False,
        "products": len({x.ean for x in inv.lines}),
        "created": created,
    }


# ---------------------------------------------------------------- ingredients and their products (R-LINK-01)


def ingredient_names(db: Session, cfg: AppConfig, week: Week | None = None) -> dict[str, dict[str, Any]]:
    """Everything that may be bought, by key: ingredients of the recipes (failed ones left out) and of the components,
    habits, consumables; or the lines of the shopping list of one week."""
    out: dict[str, dict[str, Any]] = {}

    def add(name: str, unit: str, kind: str) -> None:
        k = ingredients.key(name)
        if not k:
            return
        entry = out.setdefault(
            k, {"key": k, "name": ingredients.split_detail(name)[0], "units": set(), "count": 0, "kind": kind}
        )
        entry["count"] += 1
        if unit:
            entry["units"].add(unit)

    if week is not None:
        for i in week.shopping_items:
            add(i.name, i.unit if i.quantity is not None else "", i.origin)
        return out
    used = select(RecipeIngredient.name, RecipeIngredient.unit).join(Recipe).where(Recipe.status != "failed")
    for name, unit in db.execute(used):
        add(name, unit, "recipe")
    for name, unit in db.execute(select(ComponentIngredient.name, ComponentIngredient.unit).join(Component)):
        add(name, unit, "recipe")
    for kind, items in (("habit", cfg.habits), ("consumable", cfg.consumables)):
        for item in items:
            add(item.name, "", kind)
    return out


def links_by_key(db: Session) -> dict[str, list[ProductLink]]:
    out: dict[str, list[ProductLink]] = {}
    for link in db.scalars(select(ProductLink).order_by(ProductLink.position, ProductLink.id)):
        out.setdefault(link.name_key, []).append(link)
    return out


def set_links(db: Session, name_key: str, product_ids: list[int], chosen_by: str) -> None:
    """The products of an ingredient, the preferred one first."""
    for link in db.scalars(select(ProductLink).where(ProductLink.name_key == name_key)):
        db.delete(link)
    db.flush()
    for n, product_id in enumerate(dict.fromkeys(product_ids)):
        load(db, product_id)
        db.add(ProductLink(name_key=name_key, product_id=product_id, position=n, chosen_by=chosen_by))
    db.flush()


def info_of(db: Session, name_key: str) -> IngredientInfo:
    info = db.get(IngredientInfo, name_key)
    if info is None:
        info = IngredientInfo(name_key=name_key, weights={}, ignored=False)
        db.add(info)
    return info


def ingredient_dicts(db: Session, cfg: AppConfig, today: date) -> list[dict[str, Any]]:
    names = ingredient_names(db, cfg)
    sections = {p.id: p.section for p in db.scalars(select(Product).where(Product.status != rules.REJECTED))}
    links = links_by_key(db)
    at_home = _at_home(db, align_week_start(today, cfg.week_start_day), _Left(db, cfg, links))
    infos = {i.name_key: i for i in db.scalars(select(IngredientInfo))}
    for key in links.keys() - names.keys():  # typed in the notepad of a list
        names[key] = {"key": key, "name": key, "units": set(), "count": 0, "kind": "notepad"}

    def keeps(key: str, name: str) -> bool:
        if key in infos and infos[key].lasting is not None:
            return bool(infos[key].lasting)
        return stock.keeps(
            next((sections[x.product_id] for x in links.get(key, []) if x.product_id in sections), ""), name
        )

    return [
        {
            **{k: v for k, v in n.items() if k != "units"},
            "units": sorted(n["units"]),
            "ignored": bool(infos[key].ignored) if key in infos else False,
            "weights": infos[key].weights if key in infos else {},
            "lasting": infos[key].lasting if key in infos else None,
            "keeps": keeps(key, n["name"]),  # R-LAST-01
            "home_until": at_home.get(key),  # R-LAST-05
            "products": [{"id": x.product_id, "chosen_by": x.chosen_by} for x in links.get(key, [])],
        }
        for key, n in sorted(names.items(), key=lambda x: (-x[1]["count"], x[0]))
    ]


Home = Literal["need", "have", "never"]


class _Left:
    """R-LAST-06: how long an answer about an ingredient, or a product named like its line, holds."""

    def __init__(self, db: Session, cfg: AppConfig, links: dict[str, list[ProductLink]]) -> None:
        self.often = Often(db)
        self.by_id = {p.id: p for p in self.often.products}
        self.links, self.aisles = links, cfg.shopping_categories
        self.own = {ingredients.key(_own_name(p, links)): p for p in reversed(self.often.products)}

    def products(self, name_key: str) -> list[Product]:
        """Those of the ingredient, the preferred one first, and those that meet the same need: they count together,
        unless the preferred one is out of its group."""
        linked = [p for x in self.links.get(name_key, []) if (p := self.by_id.get(x.product_id))]
        usable = [p for p in linked if p.status != rules.REJECTED] or linked
        if not usable:
            return [self.own[name_key]] if name_key in self.own else []
        first = usable[0]
        if first.alone:
            return [first]
        together = [p for p in linked if not p.alone] + self.often.pool(first)
        return list({p.id: p for p in [first, *together]}.values())

    def written(self, name_key: str) -> int | None:
        found = self.products(name_key)
        return self.often.written(found[0]) if found else None

    def holds(self, name_key: str) -> timedelta:
        found = self.products(name_key)
        first = found[0] if found else None
        aisle = (rules.aisle(first.section, self.aisles) or first.section) if first else ""
        return self.often.holds(first, aisle, first.name if first else name_key, found)


def _at_home(db: Session, start: date, known: _Left) -> dict[str, date]:
    """R-LAST-05: what an answer says to be at home from the week of `start`, and the last day it counts."""
    last: dict[str, tuple[date, bool]] = {}
    for name_key, left, day in db.execute(
        select(StockAnswer.name_key, StockAnswer.left, Week.start_date)
        .join(Week, Week.id == StockAnswer.week_id)
        .where(Week.start_date >= start - timedelta(days=stock.LONGEST))
        .order_by(Week.start_date)
    ):
        last[name_key] = (day, left)
    out = {}
    for k, (day, some) in last.items():
        until = day + known.holds(k)
        # « No » is bought that week: at home from the next one.
        if until > start and (some or day < start):
            out[k] = until - timedelta(days=1)
    return out


def set_home(db: Session, cfg: AppConfig, today: date, names: list[str], home: Home) -> None:
    """R-LAST-05: said of an ingredient without waiting for a list to ask. have: some is at home, like « Yes » to « Is
    there any left? » in the week of today; never: not bought here; need: bought when the menu takes it."""
    start = align_week_start(today, cfg.week_start_day)
    name_keys = {ingredients.key(n) for n in names} - {""}
    said = select(StockAnswer).join(Week, Week.id == StockAnswer.week_id).where(StockAnswer.name_key.in_(name_keys))
    for a in db.scalars(said.where(Week.start_date >= start - timedelta(days=stock.LONGEST))):
        db.delete(a)
    for name_key in name_keys:
        info_of(db, name_key).ignored = home == "never"
    db.flush()
    if home == "have":
        week = get_or_create_week(db, start, cfg)
        db.add_all(StockAnswer(week_id=week.id, name_key=k, left=True) for k in name_keys)
        db.flush()


# ---------------------------------------------------------------- the shopping list in products (R-PACK-01, R-ORDER-01)


def _answers(db: Session, week: Week, left: _Left) -> tuple[dict[str, bool], set[str]]:
    """R-LAST-03: the answers of this week, and the ingredients answered in the weeks before that still count."""
    now: dict[str, bool] = {}
    before: dict[str, date] = {}
    since = week.start_date - timedelta(days=stock.LONGEST)
    for a, start in db.execute(
        select(StockAnswer, Week.start_date)
        .join(Week, Week.id == StockAnswer.week_id)
        .where(Week.start_date >= since, Week.start_date <= week.start_date)
        .order_by(Week.start_date)
    ):
        if start == week.start_date:
            now[a.name_key] = a.left
        else:
            before[a.name_key] = start
    return now, {k for k, day in before.items() if week.start_date < day + left.holds(k)}


def shopping_view(db: Session, week: Week, cfg: AppConfig) -> dict[str, Any]:
    """For each line: the product of each store, the packs and what they cost; then one order or two. What is still at
    home (R-LAST-03) is not bought: `ignored`, like tap water, with the reason in `stock`."""
    links = links_by_key(db)
    keys = {i.id: ingredients.key(i.name) for i in week.shopping_items}
    wanted = {link.product_id for k in keys.values() for link in links.get(k, [])}
    products = {p.id: p for p in every(db) if p.id in wanted and p.status != rules.REJECTED} if wanted else {}
    infos = {
        i.name_key: i for i in db.scalars(select(IngredientInfo).where(IngredientInfo.name_key.in_(keys.values())))
    }
    stores = [s for s in cfg.stores if s.enabled]
    lines: dict[int, dict[str, Any]] = {}
    costs: dict[int, dict[str, float]] = {}
    known = _Left(db, cfg, links)
    answers, recent = _answers(db, week, known)
    followed = set(db.scalars(select(StockAnswer.name_key).where(StockAnswer.name_key.in_(keys.values()))))

    def doubtful(name_key: str) -> set[int]:
        """R-PACK-02: the products whose pack cannot be what their card says. One that passed a review can."""
        prices: dict[int, tuple[float, str]] = {}
        for link in links.get(name_key, []):
            p = products.get(link.product_id)
            paid = min((x.price for o in p.offers if (x := last_price(o))), default=None) if p else None
            if p and (per := rules.per_unit(paid, p.amount, p.amount_unit)):
                prices[p.id] = per
        return {
            i
            for i, (price, unit) in prices.items()
            if not products[i].checks
            and rules.doubtful(price, [v for j, (v, u) in prices.items() if j != i and u == unit])
        }

    def left(i: ShoppingItem, first: Product | None, info: IngredientInfo | None) -> dict[str, Any] | None:
        """R-LAST: what is known of what is left of a line of the menu; None = not followed."""
        name_key = keys[i.id]
        lasting = info.lasting if info else None
        if lasting is None:
            # R-LAST-05: once said to be at home, it is followed, without any product too.
            lasting = name_key in followed or (first is not None and stock.keeps(i.category or first.section, i.name))
        if i.origin != "menu" or not lasting:
            return None
        weights = rules.weights_of(name_key, info.weights if info else {})
        sized = first is not None and first.id not in doubtful(name_key)
        need = rules.share(i.quantity, i.unit, first.amount, first.amount_unit, weights) if first and sized else None
        bought_before = purchases(known.products(name_key) if first else [], week.start_date)
        until = stock.runs_out(bought_before, known.written(name_key) if first else None)
        big = need is not None and need > stock.BIG
        state, why = stock.decide(week.start_date, until, big, answers.get(name_key), name_key in recent)
        return {"state": state, "why": why, "last": max((d for d, _ in bought_before), default=None), "until": until}

    for i in week.shopping_items:
        info = infos.get(keys[i.id])
        if info is not None and info.ignored:
            lines[i.id] = {"key": keys[i.id], "ignored": True, "choices": [], "stock": None}
            continue
        first = next((products[x.product_id] for x in links.get(keys[i.id], []) if x.product_id in products), None)
        at_home = left(i, first, info)
        if at_home and at_home["state"] == "home":
            lines[i.id] = {"key": keys[i.id], "ignored": True, "choices": [], "stock": at_home}
            continue
        choices = []
        doubts = doubtful(keys[i.id])
        for link in links.get(keys[i.id], []):
            p = products.get(link.product_id)
            if p is None:
                continue
            weights = rules.weights_of(keys[i.id], info.weights if info else {})
            n = rules.packs(i.quantity, i.unit, p.amount, p.amount_unit, weights, cfg.pack_missing)
            if p.id in doubts:
                n = rules.Packs(1, False)
            if i.origin != "menu" and i.quantity and not i.unit:
                n = rules.Packs(math.ceil(i.quantity), True)  # R-SHOP-07: « 2 » typed by hand is two packs
            prices: dict[str, Any] = {}
            for o in p.offers:
                if (last := last_price(o)) is not None:
                    cost = round(last.price * n.count, 2)
                    prices[o.store_id] = {"price": last.price, "day": last.day, "cost": cost}
            choices.append(
                {
                    "product_id": p.id,
                    "name": p.name,
                    "brand": p.brand,
                    "amount": p.amount,
                    "amount_unit": p.amount_unit,
                    "status": p.status,
                    "chosen_by": link.chosen_by,
                    "health": scores(p.facts)["health"],
                    "green": p.facts.get("green", ""),
                    "packs": n.count,
                    "sure": n.sure,
                    "doubtful": p.id in doubts,
                    "alone": p.alone,
                    "stores": prices,
                }
            )
        lines[i.id] = {"key": keys[i.id], "ignored": False, "choices": choices, "stock": at_home}
        by_store: dict[str, float] = {}
        for s in stores:  # the preferred product among those this store sells
            # R-LAST-07: a product that counts alone is never replaced without asking.
            offered = choices[:1] if choices and choices[0]["alone"] else choices
            offer = next((c["stores"][s.id] for c in offered if s.id in c["stores"]), None)
            if offer is not None:
                by_store[s.id] = offer["cost"]
        if by_store:
            costs[i.id] = by_store
    plan = rules.compare(costs, [rules.StoreRule(s.id, s.min_order, s.fee) for s in stores], cfg.second_order_saving)
    for i in week.shopping_items:  # R-SHOP-05
        first = next((products[x.product_id] for x in links.get(keys[i.id], []) if x.product_id in products), None)
        lines[i.id]["aisle"] = (rules.aisle(first.section, cfg.shopping_categories) or first.section) if first else ""
    to_buy = [x for x in lines.values() if not x["ignored"]]
    return {
        "lines": lines,
        "restock": [  # R-LAST-04
            {
                "product_id": p.id,
                "name": p.name,
                "brand": p.brand,
                "photo_url": photos.url_of(p.photo),
                "last": last,
                "until": until,
            }
            for p, last, until in _restockable(db, week, cfg, known)
        ],
        "missing": sum(not x["choices"] for x in to_buy),
        "unpriced": sum(bool(x["choices"]) for x in to_buy) - len(costs),
        "plan": {
            "best": vars(plan["best"]),
            "two": vars(plan["two"]) if plan["two"] else None,
            "more": plan["more"],
            "saving": plan["saving"],
        }
        if plan
        else None,
    }


def _own_name(p: Product, links: dict[str, list[ProductLink]]) -> str:
    """R-SHOP-07: the line of a product: its name, with its brand when that name already stands for another product."""
    same = links.get(ingredients.key(p.name))
    return f"{p.name} {p.brand}".strip() if same and same[0].product_id != p.id else p.name


def _restockable(db: Session, week: Week, cfg: AppConfig, left: _Left) -> list[tuple[Product, date, date]]:
    """R-LAST-04: the needs no recipe has, not on the list, that run out before the end of the week: the product bought
    last, the day it was, and the day it runs out."""
    recipes = {k for k, n in ingredient_names(db, cfg).items() if n["kind"] == "recipe"}
    on_list = {ingredients.key(i.name) for i in week.shopping_items}
    links = left.links
    cooked = {x.product_id for k in recipes for x in links.get(k, [])}
    listed = {x.product_id for k in on_list for x in links.get(k, [])}
    now, recent = _answers(db, week, left)
    said = on_list | now.keys() | recent
    out = []
    seen: set[int] = set()
    for p in left.often.products:
        if p.id in seen:
            continue
        together = left.often.pool(p)
        seen |= {x.id for x in together}
        if any(x.id in listed or ingredients.key(_own_name(x, links)) in said for x in together):
            continue
        usable = [x for x in together if x.id not in cooked and x.status != rules.REJECTED]
        bought_days = {x.id: [d for d, _ in purchases([x], week.start_date)] for x in usable}
        usable = [x for x in usable if bought_days[x.id]]
        until = stock.runs_out(purchases(usable, week.start_date), left.often.written(p))
        if until is not None and stock.to_restock(week.start_date, until):
            last = max(usable, key=lambda x: (max(bought_days[x.id]), len(bought_days[x.id])))
            if p.group is not None and not p.alone:  # R-SPEND-08: the one preferred for this need
                first = [x.product_id for x in links.get(ingredients.key(p.group.name), [])][:1]
                last = next((x for x in usable if x.id in first), last)
            out.append((last, max(bought_days[last.id]), until))
    return sorted(out, key=lambda x: (x[2], x[0].name))


def restock(db: Session, week: Week, cfg: AppConfig, product_id: int, some_left: bool | None) -> None:
    """R-LAST-04: « Some is left » hides it as long as R-LAST-06 says (None: that answer is taken back);
    else it goes on the list, kept when the list is made again. Already on it: nothing more."""
    p = load(db, product_id)
    links = links_by_key(db)
    name = _own_name(p, links)
    name_key = ingredients.key(name)
    if some_left:
        _save_answer(db, week, name_key, True)
        return
    _forget_answer(db, week, name_key)
    if some_left is None or any(ingredients.key(i.name) == name_key for i in week.shopping_items):
        return
    others = [x.product_id for x in links.get(name_key, [])]
    if not others or others[0] != p.id:
        set_links(db, name_key, [p.id, *(x for x in others if x != p.id)], "user")
    aisle = rules.aisle(p.section, cfg.shopping_categories)
    week.shopping_items.append(ShoppingItem(origin="notepad", name=name[:160], category=aisle))
    db.flush()


def set_packs(db: Session, week: Week, cfg: AppConfig, product_id: int, count: int) -> None:
    """R-SHOP-07: so many packs of a product on the list, beside what the menu asks for; 0 = off the list."""
    p = load(db, product_id)
    links = links_by_key(db)
    name = _own_name(p, links)
    name_key = ingredients.key(name)
    line = next(
        (i for i in week.shopping_items if i.origin != "menu" and ingredients.key(i.name) == name_key),
        None,
    )
    if count == 0:
        if line is not None:
            delete_shopping_item(week, line.id)
            db.flush()
        return
    _forget_answer(db, week, name_key)
    others = [x.product_id for x in links.get(name_key, [])]
    if not others or others[0] != p.id:
        set_links(db, name_key, [p.id, *(x for x in others if x != p.id)], "user")
    if line is None:
        aisle = rules.aisle(p.section, cfg.shopping_categories)
        line = ShoppingItem(origin="notepad", name=name[:160], category=aisle)
        week.shopping_items.append(line)
    line.quantity, line.unit = count, ""
    db.flush()


def _forget_answer(db: Session, week: Week, name_key: str) -> None:
    for a in db.scalars(select(StockAnswer).where(StockAnswer.week_id == week.id, StockAnswer.name_key == name_key)):
        db.delete(a)


def _save_answer(db: Session, week: Week, name_key: str, some_left: bool) -> None:
    answer = db.scalar(
        select(StockAnswer).where(StockAnswer.week_id == week.id, StockAnswer.name_key == name_key)
    ) or StockAnswer(week_id=week.id, name_key=name_key)
    answer.left = some_left
    db.add(answer)
    db.flush()


def answer_stock(db: Session, week: Week, cfg: AppConfig, item_id: int, some_left: bool) -> None:
    """R-LAST-03: « Is there any left? », for this week and as long as R-LAST-06 says."""
    line = shopping_view(db, week, cfg)["lines"].get(item_id)
    if line is None:
        raise not_found("shopping item")
    item = next(i for i in week.shopping_items if i.id == item_id)
    # Not followed yet: a line of the menu starts to be (R-LAST-05).
    if line["stock"] is None and (item.origin != "menu" or line["ignored"]):
        raise HTTPException(409, "what is left of this line is not followed")
    _save_answer(db, week, line["key"], some_left)


def none_left(db: Session, week: Week, name: str) -> None:
    """R-SHOP-10: said in the kitchen: what was thought to be at home for this week is bought."""
    _save_answer(db, week, ingredients.key(name), False)


# ---------------------------------------------------------------- not sold under its barcode (R-CART-05, R-CART-06)


def _lines(week: Week, item_ids: list[int]) -> list[ShoppingItem]:
    lines = [i for i in week.shopping_items if i.id in item_ids]
    if len(lines) != len(set(item_ids)):
        raise not_found("shopping item")
    return lines


def match(
    db: Session, week: Week, cfg: AppConfig, product_id: int, item_ids: list[int], found: list[dict[str, Any]]
) -> dict[str, Any]:
    """R-CART-05: what to put in the cart when the store does not show the product wanted. Saves nothing."""
    lines, wanted = _lines(week, item_ids), load(db, product_id)
    refused = set(db.scalars(select(Product.ean).where(Product.status == rules.REJECTED)))
    found = [f for f in found if f["ean"] not in refused]
    sizes = [openfoodfacts.amount_in(f["size"]) for f in found]
    shown = [
        rules.Shown(rules.Item(f["name"], f["brand"], f["ean"], *size), f["bought"])
        for f, size in zip(found, sizes, strict=True)
    ]
    auto, close = rules.choose(item_of(wanted), [i.name for i in lines], shown, ask=wanted.alone)

    def dose(n: int) -> dict[str, Any]:
        amount, unit = sizes[n]
        count, sure = 0, True
        for i in lines:
            name_key = ingredients.key(i.name)
            info = db.get(IngredientInfo, name_key)
            weights = rules.weights_of(name_key, info.weights if info else {})
            p = rules.packs(i.quantity, i.unit, amount, unit, weights, cfg.pack_missing)
            count, sure = count + p.count, sure and p.sure
        return {"ean": found[n]["ean"], "amount": amount, "amount_unit": unit, "packs": count, "sure": sure}

    return {"auto": None if auto is None else dose(auto), "choices": [dose(n) for n in close]}


def keep_choice(
    db: Session,
    week: Week,
    store: Store,
    product_id: int | None,
    item_ids: list[int],
    found: dict[str, Any],
    day: date,
) -> Product:
    """R-CART-06: the product put in the cart comes first for these ingredients; the former one stays behind.
    R-CART-10: a line without a product takes the one put in the cart by hand."""
    lines = _lines(week, item_ids)
    former = load(db, product_id).section if product_id is not None else lines[0].category
    if found["url"] and not shops.at_store(found["url"], store):
        raise HTTPException(422, "this address does not belong to this store")
    p = db.scalar(select(Product).where(Product.ean == found["ean"]))
    if p is None:
        name, brand = " ".join(found["name"].split()), found["brand"].strip()
        if brand and len(name) > len(brand) and name.lower().endswith(" " + brand.lower()):
            name = name[: -len(brand)].strip()  # « Riz rond DODO »
        amount, unit = openfoodfacts.amount_in(found["size"])
        p = Product(source="user", facts={}, offers=[], status="", reject_reason="", remarks="")
        card = {"name": name, "brand": brand, "section": former, "amount": amount, "amount_unit": unit}
        if not rules.aisle(former, get_config(db).shopping_categories):
            card["section"] = ""
        apply(db, p, {"ean": found["ean"], **card})
        db.add(p)
        db.flush()
    elif p.status == rules.REJECTED:
        p.status, p.reject_reason = "", ""  # the user has just chosen it
    o = offer_of(p, store.id)
    o.url = found["url"] or o.url
    if found["price"]:
        add_price(o, day, found["price"], "page")
    links = links_by_key(db)
    for name_key in {ingredients.key(i.name) for i in lines}:
        ids = [x.product_id for x in links.get(name_key, [])]
        set_links(db, name_key, [p.id, *(i for i in ids if i != p.id)], "user")
    return p


# ---------------------------------------------------------------- audits (R-AUDIT-01)


def audit_dicts(db: Session) -> list[dict[str, Any]]:
    """The last audit of each product still in use."""
    last = select(func.max(ProductAudit.id)).group_by(ProductAudit.product_id)
    rows = db.scalars(select(ProductAudit).where(ProductAudit.id.in_(last)).order_by(ProductAudit.id.desc()))
    known = {e: i for e, i in db.execute(select(Product.ean, Product.id)) if e}
    out = []
    for a in rows:
        if a.product.status == rules.REJECTED and not a.decision:
            continue
        candidates = [{**c, "product_id": known.get(c["ean"])} for c in a.candidates]
        out.append(
            {
                "id": a.id,
                "product_id": a.product_id,
                "verdict": a.verdict,
                "summary": a.summary,
                "points": a.points,
                "candidates": candidates,
                "decision": a.decision,
                "created_at": a.created_at,
            }
        )
    return out


def replace_product(db: Session, old: Product, new: Product) -> None:
    """R-AUDIT-02: the new product comes first wherever the old one served; the old one stays behind, as a spare."""
    new.status = rules.APPROVED
    for name_key, links in links_by_key(db).items():
        ids = [x.product_id for x in links]
        if old.id in ids:
            set_links(db, name_key, [new.id, *(i for i in ids if i != new.id)], "user")


# ---------------------------------------------------------------- cards read again (R-CLEAN-01)


def to_review(db: Session, now: datetime) -> list[Product]:
    """R-CLEAN-02: the cards never read as they are now, then those to read a second time. Never a rejected one, nor
    one whose proposal waits for the user. The most bought first: a mistake there costs the most."""
    rows = [
        p
        for p in every(db)
        if p.status != rules.REJECTED
        and not p.review
        and (p.reviewed_at is None or (p.checks < CHECKS and p.reviewed_at <= now - CHECK_AGAIN))
    ]
    return sorted(rows, key=lambda p: (p.reviewed_at is not None, -bought(p), p.id))


def before_on_invoice(db: Session, p: Product) -> str:
    """The product printed just before on the invoice that created this one: it may hold the start of its name."""
    first = db.execute(
        select(ProductPrice.id, ProductPrice.invoice_id)
        .join(ProductOffer)
        .where(ProductOffer.product_id == p.id, ProductPrice.invoice_id.is_not(None))
        .order_by(ProductPrice.id)
    ).first()
    if first is None:
        return ""
    other = db.scalar(
        select(Product)
        .join(ProductOffer)
        .join(ProductPrice)
        .where(ProductPrice.invoice_id == first[1], ProductPrice.id < first[0])
        .order_by(ProductPrice.id.desc())
        .limit(1)
    )
    return f"{other.name} {other.brand}".strip() if other else ""


def decide_reviews(db: Session, product_ids: list[int], accept: bool) -> int:
    """The proposals taken or refused; a product whose proposal is gone meanwhile is left alone."""
    n = 0
    for p in db.scalars(select(Product).where(Product.id.in_(product_ids), Product.status != rules.REJECTED)):
        if not p.review:
            continue
        for field, value in p.review["changes"].items() if accept else ():
            setattr(p, field, value)
        p.review = {}
        # R-CLEAN-02: refused, the card is right: never asked again. Accepted: read once more later.
        p.checks = 1 if accept else CHECKS
        check = db.scalar(
            select(ProductCheck).where(ProductCheck.product_id == p.id).order_by(ProductCheck.id.desc()).limit(1)
        )
        if check is not None:
            check.decision = "accepted" if accept else "refused"
        n += 1
    return n


def today(now: datetime) -> date:
    return today_paris(now)
