"""Search everywhere (R-SEARCH-03): one query over recipes, components, ideas, weeks and shopping lists, results
grouped by domain. A match ignores case and accents; every word of the query must appear. At most LIMIT results
per domain, most recent first for weeks and shopping lists. A failed recipe is not found here (R-RATE-02)."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from itadaki.domain.shopping import normalize_name
from itadaki.models import Component, Idea, Recipe, ShoppingItem, Week
from itadaki.services import proposal_label

LIMIT = 8


def _matches(words: list[str], *texts: str) -> bool:
    haystack = normalize_name(" ".join(t for t in texts if t))
    return all(w in haystack for w in words)


def _week(w: Week, hits: list[str]) -> dict[str, Any]:
    """A week found: its start date (the interface writes it out) and what matched there."""
    return {"id": w.start_date.isoformat(), "title": w.start_date.isoformat(), "detail": ", ".join(hits[:3])}


def search(db: Session, q: str) -> dict[str, list[dict[str, Any]]]:
    words = normalize_name(q).split()
    out: dict[str, list[dict[str, Any]]] = {k: [] for k in ("recipes", "components", "ideas", "weeks", "shopping")}
    if not words:
        return out
    for r in db.scalars(select(Recipe).where(Recipe.status != "failed").order_by(Recipe.name)):
        if len(out["recipes"]) < LIMIT and _matches(
            words, r.name, " ".join(r.tags), " ".join(r.equipment), " ".join(i.name for i in r.ingredients), r.country
        ):
            out["recipes"].append(
                {"id": r.id, "title": r.name, "detail": ", ".join(r.tags), "country": r.country, "photo": r.photo}
            )
    for c in db.scalars(select(Component).order_by(Component.name)):
        if len(out["components"]) < LIMIT and _matches(words, c.name, " ".join(i.name for i in c.ingredients)):
            out["components"].append({"id": c.id, "title": c.name, "detail": c.category})
    for i in db.scalars(select(Idea).order_by(Idea.name)):
        if len(out["ideas"]) < LIMIT and _matches(words, i.name, i.note):
            out["ideas"].append({"id": i.id, "title": i.name, "detail": i.note})
    for w in db.scalars(select(Week).order_by(Week.start_date.desc())):
        if len(out["weeks"]) >= LIMIT and len(out["shopping"]) >= LIMIT:
            break
        found = [proposal_label(db, p) for p in w.proposals if p.status != "rejected"]
        found += [x for s in w.slots for x in (s.event, s.fixed, s.off_track) if x]
        hits = [x for x in found if _matches(words, x)]
        if hits and len(out["weeks"]) < LIMIT:
            out["weeks"].append(_week(w, hits))
        items = [it.name for it in db.scalars(select(ShoppingItem).where(ShoppingItem.week_id == w.id))]
        hits = [x for x in items if _matches(words, x)]
        if hits and len(out["shopping"]) < LIMIT:
            out["shopping"].append(_week(w, hits))
    return out
