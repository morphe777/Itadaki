"""Product runs, in the background: ingredients linked to products (R-LINK-01), products audited (R-AUDIT-01), cards
read again (R-CLEAN-01).

One transaction per step, the AI and the internet outside of them, one run at a time. What the user chose is never
changed: a run only fills what is empty, or advises.
"""

from __future__ import annotations

import logging
import re
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from datetime import time as clock_time
from functools import partial
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from itadaki import products as store
from itadaki.domain import products as rules
from itadaki.domain.config import AppConfig
from itadaki.domain.week import PARIS
from itadaki.engine.discovery import Web
from itadaki.engine.llm import LLM
from itadaki.engine.prompts import prompt
from itadaki.engine.schemas import AuditOut, GroupsOut, LinksOut, ProductCardOut, ProductCardsOut
from itadaki.models import Product, ProductAudit, ProductCheck, ProductGroup, ProductRun, Week
from itadaki.openfoodfacts import Busy, OpenFoodFacts
from itadaki.services import get_config

log = logging.getLogger("itadaki.products")

Sessions = Callable[[], Any]
BATCH = 30  # ingredients in one question to the AI
CARDS = 10  # products in one question of a review
BY_HAND = 50  # R-CLEAN-02: cards of a review started by the user
PROOFS = 5  # pages found on the internet shown to the AI for one product
GROUPS = 100  # products in one question about what they are bought for
NIGHT = (4, 7)  # R-CLEAN-02: from 4 to 7 in the morning, Paris time
RETRY = timedelta(hours=1)
FOUND_BATCH = 10  # ingredients whose products come from the shops
HITS = 6  # products of a shop search shown to the AI
CANDIDATES = 6  # products compared to the audited one
PRICE_DAYS = 365  # an older price seen in a shop says nothing
PER_MINUTE = 12  # R-FOOD-01: products read in the background at each tick


class Cancelled(Exception):
    pass


# ---------------------------------------------------------------- runs


def start_run(sessions: Sessions, kind: str, auto: bool = False) -> int:
    with sessions() as db, db.begin():
        if db.scalar(select(ProductRun).where(ProductRun.status == "running")) is not None:
            raise HTTPException(409, "a product run is already going on")
        run = ProductRun(kind=kind, auto=auto)
        db.add(run)
        db.flush()
        run_id: int = run.id
    return run_id


def review_due(db: Session, now: datetime) -> bool:
    """R-CLEAN-02: is it time for the review of the night? Once a night; tried again an hour after a failure."""
    here = now.astimezone(PARIS)
    if not NIGHT[0] <= here.hour < NIGHT[1] or not get_config(db).review_products:
        return False
    if db.scalar(select(ProductRun).where(ProductRun.status == "running")) is not None:
        return False
    midnight = datetime.combine(here.date(), clock_time(), PARIS).astimezone(UTC)
    last = db.scalar(
        select(ProductRun)
        .where(ProductRun.auto, ProductRun.started_at >= midnight)
        .order_by(ProductRun.id.desc())
        .limit(1)
    )
    if last is not None and (last.status != "failed" or last.started_at > now - RETRY):
        return False
    return bool(store.to_review(db, now)) or bool(_ungrouped(db))


def _ungrouped(db: Session) -> list[Product]:
    return list(
        db.scalars(
            select(Product)
            .where(Product.grouped.is_(False), Product.alone.is_(False), Product.status != rules.REJECTED)
            .order_by(Product.id)
        )
    )


def cancel_run(db: Session) -> None:
    run = db.scalar(select(ProductRun).where(ProductRun.status == "running"))
    if run is not None:
        run.cancel_requested = True


def interrupt_stale_runs(db: Session) -> None:
    for run in db.scalars(select(ProductRun).where(ProductRun.status == "running")):
        run.status, run.error, run.finished_at = "failed", "interrupted by a restart", datetime.now(UTC)


def run_dict(db: Session) -> dict[str, Any] | None:
    run = db.scalar(select(ProductRun).order_by(ProductRun.id.desc()).limit(1))
    if run is None:
        return None
    fields = ("id", "kind", "status", "total", "done", "found", "current", "note", "error", "started_at", "finished_at")
    return {k: getattr(run, k) for k in fields} | {"cancelling": run.cancel_requested}


class _Run:
    def __init__(self, sessions: Sessions, run_id: int, llm: LLM, food: OpenFoodFacts, now: datetime) -> None:
        self.sessions, self.run_id, self.llm, self.food, self.now = sessions, run_id, llm, food, now
        self.busy = False

    def step(self, **values: Any) -> None:
        """What is shown while it runs; also where a « Cancel » is heard."""
        with self.sessions() as db, db.begin():
            run = db.get(ProductRun, self.run_id)
            if run.cancel_requested:
                raise Cancelled
            for k, v in values.items():
                setattr(run, k, getattr(run, k) + v if k in ("done", "found") else v)

    def ask(self, call: Callable[[], Any], empty: Any) -> Any:
        """One question to Open Food Facts. Once it asks to wait, the run goes on without it."""
        if self.busy:
            return empty
        try:
            return call()
        except Busy:
            self.busy = True
            self.step(note="food_busy")
        except Exception as exc:
            log.warning("food_failed", extra={"error": str(exc)})
        return empty

    def _read(self, hit: dict[str, Any]) -> dict[str, Any]:
        """The whole product of a search result, which does not say everything (composition, pack)."""
        whole = self.ask(lambda: self.food.product(hit["ean"]), None) or hit
        return {**whole, "stores": [*whole["stores"], *hit["stores"]]}

    # ------------------------------------------------ R-LINK-01

    def link(self, week_id: int | None) -> None:
        with self.sessions() as db:
            cfg = get_config(db)
            week = db.get(Week, week_id) if week_id else None
            names = store.ingredient_names(db, cfg, week)
            links = store.links_by_key(db)
            usable = {p.id: p for p in store.every(db) if p.status != rules.REJECTED}
            infos = {k: store.info_of(db, k).ignored for k in names}
            db.rollback()
            todo = [
                n
                for k, n in sorted(names.items(), key=lambda x: (-x[1]["count"], x[0]))
                if not infos[k] and not any(x.product_id in usable for x in links.get(k, []))
            ]
            catalog = [_card(f"p{p.id}", p) for p in usable.values()]
        self.step(total=len(todo))
        left: list[tuple[dict[str, Any], str]] = []
        for start in range(0, len(todo), BATCH):
            batch = todo[start : start + BATCH]
            self.step(current=batch[0]["name"])
            asked = [{"id": n, "name": x["name"], "units": sorted(x["units"])} for n, x in enumerate(batch)]
            answers = self._links(cfg, asked, catalog)
            for n, x in enumerate(batch):
                a = answers.get(n)
                ids = [int(i[1:]) for i in a.products if i[1:].isdigit() and int(i[1:]) in usable] if a else []
                self._save(x["key"], ids, a, x["units"])
                if a and not ids and not a.never_bought:
                    left.append((x, a.search or x["name"]))
                else:
                    self.step(done=1, found=int(bool(ids)))
        for start in range(0, len(left), FOUND_BATCH):
            self._link_from_shops(cfg, left[start : start + FOUND_BATCH])

    def _links(self, cfg: AppConfig, asked: list[dict[str, Any]], products: list[dict[str, Any]]) -> dict[int, Any]:
        out = self.llm.structured(
            task="product_links",
            system=prompt(cfg.prompts, "product_links"),
            payload={"ingredients": asked, "products": products},
            schema=LinksOut,
        )
        return {x.id: x for x in out.ingredients}

    def _save(self, key: str, ids: list[int], answer: Any, units_used: set[str]) -> None:
        if answer is None:
            return
        with self.sessions() as db, db.begin():
            info = store.info_of(db, key)
            info.looked_at = self.now
            info.ignored = info.ignored or answer.never_bought
            info.weights = {**{w.unit: w.grams for w in answer.weights if w.unit in units_used}, **info.weights}
            now_linked = store.links_by_key(db).get(key, [])
            if ids and not any(x.chosen_by == "user" for x in now_linked):  # chosen by hand meanwhile: kept
                store.set_links(db, key, ids[:3], "ai")

    def _link_from_shops(self, cfg: AppConfig, batch: list[tuple[dict[str, Any], str]]) -> None:
        names = [s.name for s in cfg.stores if s.enabled]
        found: dict[str, dict[str, Any]] = {}
        asked = []
        for n, (x, words) in enumerate(batch):
            self.step(current=x["name"])
            hits = self.ask(partial(self.food.search, words=words, stores=names), [])[:HITS]
            for h in hits:
                found[f"f{h['ean']}"] = h
            if hits:
                ids = [f"f{h['ean']}" for h in hits]
                asked.append({"id": n, "name": x["name"], "units": sorted(x["units"]), "candidates": ids})
        answers = self._links(cfg, asked, [_facts_card(i, h) for i, h in found.items()]) if asked else {}
        allowed = {a["id"]: set(a["candidates"]) for a in asked}
        for n, (x, _) in enumerate(batch):
            a = answers.get(n)
            picked = [i for i in a.products if i in allowed.get(n, set())][:3] if a else []
            bought_ids: list[int] = []
            for i in picked:
                facts = self._read(found[i])
                with self.sessions() as db, db.begin():
                    p = store.add_from_facts(db, facts, cfg, "ai", self.now)
                    if p.status != rules.REJECTED:
                        bought_ids.append(p.id)
            self._save(x["key"], bought_ids, a, x["units"])
            self.step(done=1, found=int(bool(bought_ids)))

    # ------------------------------------------------ R-LAST-07

    def group(self) -> None:
        """Products that meet the same need are put together, once; the user has the last word."""
        with self.sessions() as db:
            cfg = get_config(db)
            todo = [(p.id, {"id": f"p{p.id}", "name": p.name, "brand": p.brand}) for p in _ungrouped(db)]
        for start in range(0, len(todo), GROUPS):
            batch = todo[start : start + GROUPS]
            self.step(current=batch[0][1]["name"])
            with self.sessions() as db:
                known = list(db.scalars(select(ProductGroup.name).order_by(ProductGroup.name)))
            out = self.llm.structured(
                task="product_groups",
                system=prompt(cfg.prompts, "product_groups"),
                payload={"groups": known, "products": [card for _, card in batch]},
                schema=GroupsOut,
            )
            answers = {x.id: x.group for x in out.products}
            with self.sessions() as db, db.begin():
                for i, card in batch:
                    p = db.get(Product, i)
                    if p is not None and not p.grouped and not p.alone:  # not changed meanwhile
                        p.grouped = True
                        p.group = store.group_named(db, answers.get(card["id"], ""))

    # ------------------------------------------------ R-CLEAN-01, R-CLEAN-02

    def review(self, web: Web | None, limit: int) -> None:
        with self.sessions() as db:
            cfg = get_config(db)
            ids = [p.id for p in store.to_review(db, self.now)][:limit]
        self.step(total=len(ids))
        self.group()
        aisles = cfg.shopping_categories
        for start in range(0, len(ids), CARDS):
            batch = ids[start : start + CARDS]
            with self.sessions() as db:
                # Deleted or rejected since the start: no longer to be read.
                rows = [p for i in batch if (p := db.get(Product, i)) is not None and p.status != rules.REJECTED]
                asked = {p.id: _state(p) for p in rows}
                cards = [_review_card(db, p, aisles) for p in rows]
                # With its barcode, the page of this very pack is found (measured on 3 products).
                words = [" ".join(x for x in (p.brand, p.name, p.ean) if x) for p in rows]
            found = 0
            if cards:
                self.step(current=cards[0]["name"])
                proofs = self._proofs(web, words)
                for card, pages in zip(cards, proofs, strict=True):
                    card["web"] = [{"n": n, "url": u, "title": h, "text": x} for n, (u, h, x) in enumerate(pages)]
                self.step()  # a « Cancel » is heard before the AI is asked
                out = self.llm.structured(
                    task="product_review",
                    system=prompt(cfg.prompts, "product_review"),
                    payload={"aisles": aisles, "products": cards},
                    schema=ProductCardsOut,
                )
                answers = {x.id: x for x in out.products}
                urls = {i: [p[0] for p in pages] for i, pages in zip(asked, proofs, strict=True)}
                found = self._save_reviews(asked, answers, aisles, urls)
            self.step(done=len(batch), found=found)

    def _proofs(self, web: Web | None, words: list[str]) -> list[list[tuple[str, str, str]]]:
        """What the internet says of each product: address, title, text. A search that fails leaves the card with Open
        Food Facts; when they all fail the run does, or cards would pass without having been checked."""
        if web is None:
            return [[] for _ in words]

        def one(query: str) -> list[tuple[str, str, str]] | None:
            try:
                return [
                    (r.url, r.title[:200], (r.snippet or _text(web, r.url))[:400]) for r in web.search(query)[:PROOFS]
                ]
            except Exception as exc:
                log.warning("product_search_failed", extra={"query": query, "error": str(exc)})
                return None

        with ThreadPoolExecutor(max_workers=4) as pool:
            out = list(pool.map(one, words))
        if words and all(x is None for x in out):
            raise RuntimeError("every search provider failed")
        return [x or [] for x in out]

    def _save_reviews(
        self, asked: dict[int, Any], answers: dict[str, ProductCardOut], aisles: list[str], urls: dict[int, list[str]]
    ) -> int:
        found = 0
        with self.sessions() as db, db.begin():
            for i, state in asked.items():
                p, a = db.get(Product, i), answers.get(f"p{i}")
                # Changed meanwhile: for the next review.
                if a is None or p is None or p.status == rules.REJECTED or _state(p) != state:
                    continue
                changes = {} if a.ok else _changes(p, a, aisles)
                reason = " ".join(a.reason.split())
                p.reviewed_at = self.now
                p.review = {"changes": changes, "reason": reason} if not a.ok and (changes or reason) else {}
                if not p.review:
                    p.checks += 1
                db.add(
                    ProductCheck(
                        product_id=i,
                        created_at=self.now,
                        result="ok" if not p.review else "changes" if changes else "doubt",
                        reason=reason,
                        changes=changes,
                        sources=[urls[i][n] for n in dict.fromkeys(a.proofs) if 0 <= n < len(urls[i])][:3],
                    )
                )
                found += bool(p.review)
        return found

    # ------------------------------------------------ R-AUDIT-01

    def audit(self, product_id: int | None) -> None:
        with self.sessions() as db:
            cfg = get_config(db)
            ids = [product_id] if product_id else to_audit(db, cfg.audit_products)
        self.step(total=len(ids))
        for i in ids:
            self._audit(cfg, i, forced=product_id is not None)
            self.step(done=1)

    def _audit(self, cfg: AppConfig, product_id: int, forced: bool) -> None:
        with self.sessions() as db:
            p = store.load(db, product_id)
            label, ean = p.name, p.ean or ""
            unread = forced and ean and not p.facts
        self.step(current=label)
        if unread and (read := self.ask(lambda: self.food.product(ean), None)):
            with self.sessions() as db, db.begin():
                store.use_facts(store.load(db, product_id), read, self.now)
        with self.sessions() as db:
            p = store.load(db, product_id)
            card, facts = _card("product", p, full=True), dict(p.facts)
            known = {x.ean: x for x in store.every(db) if x.ean and x.id != p.id}
            rejected = {e for e, x in known.items() if x.status == rules.REJECTED}
            prices = {e: _own_price(x) for e, x in known.items()}
        if not facts and forced:
            raise ValueError("Open Food Facts does not know this product")
        found = [f for f in self._close(cfg, facts, ean) if f["ean"] not in rejected]
        candidates: list[dict[str, Any]] = []
        for f in found[:CANDIDATES]:
            whole = self._read(f)
            price = prices.get(f["ean"]) or self._seen_price(cfg, f["ean"])
            sold = [s.id for s in store.stores_of(whole, cfg.stores)]
            candidates.append({"facts": whole, "price": price, "stores": sold})
        payload = {
            "product": card,
            "candidates": [
                _facts_card(f"c{n}", c["facts"], full=True) | {"price": c["price"], "stores": c["stores"]}
                for n, c in enumerate(candidates)
            ],
            "allergies": cfg.allergies,
        }
        out = self.llm.structured(
            task="product_audit", system=prompt(cfg.prompts, "product_audit"), payload=payload, schema=AuditOut
        )
        better: list[dict[str, Any]] = []
        for b in out.better[:3]:
            n = int(b.id[1:]) if b.id[1:].isdigit() else -1
            if 0 <= n < len(candidates) and all(x["ean"] != candidates[n]["facts"]["ean"] for x in better):
                better.append(_advice(candidates[n], b.reason))
        with self.sessions() as db, db.begin():
            db.add(
                ProductAudit(
                    product_id=product_id,
                    verdict="replace" if better else "keep",
                    summary=" ".join(out.summary.split()),
                    points=[x.model_dump() for x in out.points[:5]],
                    candidates=better,
                )
            )
        self.step(found=int(bool(better)))

    def _close(self, cfg: AppConfig, facts: dict[str, Any], ean: str) -> list[dict[str, Any]]:
        """Products of the same kind sold in the stores, those with better scores than this one, the best first."""
        names = [s.name for s in cfg.stores if s.enabled]
        mine = _grades(facts)
        found: list[dict[str, Any]] = []
        for category in list(reversed(facts.get("categories", [])))[:3]:  # the most precise first
            hits = self.ask(partial(self.food.search, category=category, stores=names), [])
            better = [h for h in hits if h["ean"] != ean and _grades(h) < mine and h["nutriscore"]]
            found += [h for h in better if all(h["ean"] != x["ean"] for x in found)]
            if len(found) >= 2:
                break
        return sorted(found, key=lambda h: (_grades(h), -h["scans"]))

    def _seen_price(self, cfg: AppConfig, ean: str) -> dict[str, Any] | None:
        """The last price people noted in one of the stores: an indication, of another shop of the same name."""
        since = (self.now - timedelta(days=PRICE_DAYS)).date().isoformat()
        for x in self.ask(lambda: self.food.prices(ean), []):
            shops = store.stores_of({"stores": [x["store"]]}, cfg.stores)
            if shops and x["day"] >= since:
                return {"price": x["price"], "day": x["day"], "store_id": shops[0].id, "seen": True}
        return None


def _text(web: Web, url: str) -> str:
    """The start of a page whose search result says nothing (Claude's own web search)."""
    try:
        return " ".join(web.page(url).text.split())
    except Exception as exc:
        log.info("product_page_refused", extra={"url": url, "error": str(exc)})
        return ""


def _grades(f: dict[str, Any]) -> tuple[int, int, int]:
    return rules.rank(rules.health(f.get("nutriscore", ""), f.get("nova"))), f.get("nova") or 5, rules.rank(f["green"])


def _own_price(p: Product) -> dict[str, Any] | None:
    offers = [(x.price, x.day, o.store_id) for o in p.offers if (x := store.last_price(o))]
    if not offers:
        return None
    price, day, store_id = min(offers)
    return {"price": price, "day": day.isoformat(), "store_id": store_id, "seen": False}


def _facts_card(ref: str, f: dict[str, Any], full: bool = False) -> dict[str, Any]:
    """A product as the AI reads it."""
    out = {
        "id": ref,
        "name": f["name"],
        "brand": f["brand"],
        "pack": f"{f['amount']:g} {f['amount_unit']}" if f["amount"] else "",
        "bio": f["bio"],
        "health": rules.health(f["nutriscore"], f["nova"]),
        "nova": f["nova"],
        "green": f["green"],
    }
    if full:
        out |= {k: f[k] for k in ("nutriscore", "composition", "nutriments", "additives")}
    return out


def _card(ref: str, p: Product, full: bool = False) -> dict[str, Any]:
    blank: dict[str, Any] = {
        "nutriscore": "",
        "nova": None,
        "green": "",
        "composition": "",
        "nutriments": {},
        "additives": [],
    }
    own = {
        "name": p.name,
        "brand": p.brand,
        "amount": p.amount,
        "amount_unit": p.amount_unit,
        "bio": store.is_bio(p),
    }
    out = _facts_card(ref, {**blank, **p.facts, **own}, full) | {"bought": store.bought(p), "status": p.status}
    if full:
        price = _own_price(p)
        per = store.per_unit_dict(price["price"] if price else None, p.amount, p.amount_unit)
        out |= {"remarks": p.remarks, "price": price, "per_unit": per}
    return out


def _state(p: Product) -> tuple[Any, ...]:
    return (p.ean, *(getattr(p, k) for k in store.CARD))


def _review_card(db: Session, p: Product, aisles: list[str]) -> dict[str, Any]:
    """A card and what helps to judge it. The aisle of the store says something even when it is not in the list."""
    f = p.facts
    aisle = rules.aisle(p.section, aisles)
    card: dict[str, Any] = {
        "id": f"p{p.id}",
        "name": p.name,
        "brand": p.brand,
        "ean": p.ean or "",
        "aisle": aisle,
        "amount": p.amount,
        "amount_unit": p.amount_unit,
    }
    price = _own_price(p)
    if price and (per := store.per_unit_dict(price["price"], p.amount, p.amount_unit)):
        card["per_unit"] = {"price": round(per["price"], 2), "unit": per["unit"]}
    if price:
        card["price"] = price["price"]
    if p.section and not aisle:
        card["store_aisle"] = p.section
    if not re.search(r"[a-zà-ÿ]", p.name) and (before := store.before_on_invoice(db, p)):
        card["before_on_invoice"] = before
    if f:
        card["open_food_facts"] = {
            "name": f.get("name", ""),
            "brand": f.get("brand", ""),
            "pack": f"{f['amount']:g} {f['amount_unit']}" if f.get("amount") else "",
            "categories": f.get("categories", [])[-4:],
        }
    return card


def _changes(p: Product, a: ProductCardOut, aisles: list[str]) -> dict[str, Any]:
    """What the answer really changes. Nothing is ever emptied, an aisle or a unit out of its list is dropped."""
    out: dict[str, Any] = {}
    for field, new, limit in (("name", a.name, 200), ("brand", a.brand, 120)):
        text = " ".join(new.split())[:limit]
        if text and text.casefold() != getattr(p, field).casefold():
            out[field] = text
    aisle = rules.aisle(a.aisle, aisles)
    if aisle and aisle != rules.aisle(p.section, aisles):
        out["section"] = aisle
    pack = (a.amount, a.amount_unit)
    if (
        a.amount
        and 0 < a.amount <= 1_000_000
        and a.amount_unit in rules.PACK_UNITS
        and pack != (p.amount, p.amount_unit)
    ):
        out |= {"amount": a.amount, "amount_unit": a.amount_unit}
    return out


def _advice(c: dict[str, Any], reason: str) -> dict[str, Any]:
    f, price = c["facts"], c["price"]
    per = store.per_unit_dict(price["price"] if price else None, f["amount"], f["amount_unit"])
    return {
        "ean": f["ean"],
        "name": f["name"],
        "brand": f["brand"],
        "amount": f["amount"],
        "amount_unit": f["amount_unit"],
        "bio": f["bio"],
        **store.scores(f),
        "stores": c["stores"],
        "price": price,
        "per_unit": per,
        "reason": " ".join(reason.split()),
    }


def to_audit(db: Session, limit: int) -> list[int]:
    """What Open Food Facts knows, never audited, the most bought first; when all are, those audited longest ago."""
    last: dict[int, datetime] = {}
    for product_id, at in db.execute(select(ProductAudit.product_id, ProductAudit.created_at).order_by("id")):
        last[product_id] = at
    ready = [p for p in store.every(db) if p.facts.get("nutriscore") and p.status != rules.REJECTED]
    ready.sort(key=lambda p: (p.id in last, last.get(p.id, datetime.min.replace(tzinfo=UTC)), -store.bought(p), p.id))
    return [p.id for p in ready[:limit]]


def execute_run(
    sessions: Sessions,
    run_id: int,
    llm: LLM,
    food: OpenFoodFacts,
    now: datetime,
    *,
    week_id: int | None = None,
    product_id: int | None = None,
    web: Web | None = None,
) -> None:
    run = _Run(sessions, run_id, llm, food, now)
    status, error = "done", ""
    try:
        with sessions() as db:
            row = db.get(ProductRun, run_id)
            kind, limit = row.kind, get_config(db).review_products if row.auto else BY_HAND
        if kind == "link":
            run.link(week_id)
        elif kind == "review":
            run.review(web, limit)
        else:
            run.audit(product_id)
    except Cancelled:
        status = "cancelled"
    except Exception as exc:
        log.exception("product_run_failed", extra={"run_id": run_id})
        status, error = "failed", str(exc)[:500]
    with sessions() as db, db.begin():
        row = db.get(ProductRun, run_id)
        row.status, row.error, row.finished_at, row.current = status, error, datetime.now(UTC), ""


def read_facts(sessions: Sessions, food: OpenFoodFacts, now: datetime, pause: float = 1.0) -> bool:
    """R-FOOD-01: a few products read at Open Food Facts, slowly. False when it asks to wait."""
    with sessions() as db:
        todo = store.to_read(db, now, PER_MINUTE)
    for product_id, ean in todo:
        try:
            facts = food.product(ean)
        except Busy:
            return False
        with sessions() as db, db.begin():
            p = db.get(Product, product_id)
            if p is not None and p.ean == ean:
                store.use_facts(p, facts, now)
        time.sleep(pause)
    return True
