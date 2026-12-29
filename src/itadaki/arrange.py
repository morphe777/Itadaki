"""R-PLACE-06: « Best days »: the dishes of the week, placed or proposed, put on the days that suit them best."""

from __future__ import annotations

from datetime import date

from fastapi import HTTPException
from sqlalchemy.orm import Session

from itadaki import services
from itadaki.domain import menu
from itadaki.domain.arrange import arrange
from itadaki.domain.config import AppConfig
from itadaki.models import Proposal, Week
from itadaki.remarks import brief_of, on_table


def movable(week: Week, today: date) -> dict[int, Proposal]:
    """The dishes that may change day. A meal of the past or already rated was eaten: it stays; so does a fixed meal."""
    open_meals = {s.position for s in week.slots if s.day >= today and not s.rating}
    return {k: p for k, p in on_table(week).items() if k in open_meals}


def best_days(db: Session, week: Week, cfg: AppConfig, today: date) -> dict[int, int]:
    """The best arrangement found: position of the meal -> proposal."""
    dishes = movable(week, today)
    brief, chosen = brief_of(db, week, cfg)
    kinds = {s.position: (s.profile, s.event, services.leftovers_for(s) > 0) for s in week.slots}
    source = arrange(brief, chosen, sorted(dishes), kinds)
    return {k: dishes[q].id for k, q in source.items()}


def rule_remarks(db: Session, week: Week, cfg: AppConfig) -> int:
    return len(menu.by_hand(*brief_of(db, week, cfg)))


def apply(week: Week, today: date, wanted: dict[int, int]) -> int:
    """Puts each dish on its meal; a dish placed stays placed, a dish proposed stays a proposal. Returns how many
    moved. 409 when the dishes are no longer those of the table (it changed meanwhile)."""
    old = movable(week, today)
    by_id = {p.id: p for p in old.values()}
    if wanted.keys() != old.keys() or sorted(wanted.values()) != sorted(by_id):
        raise HTTPException(409, "the menu changed meanwhile")
    slots = {s.position: s for s in week.slots}
    placed = {s.proposal_id for s in week.slots if s.proposal_id}
    meal_of = {pid: k for k, pid in wanted.items()}
    # A proposal behind a placed dish is not seen: it follows that dish, so that it does not come up elsewhere.
    for p in week.proposals:
        if p.status == "proposed" and p.id not in by_id and p.planned_position in old:
            p.planned_position = meal_of[old[p.planned_position].id]
    for k, pid in wanted.items():
        slots[k].proposal_id = pid if pid in placed else None
        if pid not in placed:
            by_id[pid].planned_position = k
    return sum(old[k].id != pid for k, pid in wanted.items())
