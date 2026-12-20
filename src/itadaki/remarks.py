"""What the week page says about a menu as it stands now: « The engine notes ».

- R-MENU-11: the remarks of the rules are code: computed again each time the week is read, on every dish seen in the
  table (placed, fixed or proposed), free and at once. Nothing is stored.
- R-MENU-12: the remarks of the AI are stored with the dish they are about. One is shown while that dish is still on
  that meal. The AI reads the menu again only when asked; the menu it last read is kept, to say when it changed since.
"""

from __future__ import annotations

import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from itadaki.domain import foods, menu
from itadaki.domain.config import AppConfig
from itadaki.models import Component, Proposal, Recipe, Slot, Week
from itadaki.services import (
    check_context,
    main_foods,
    proposal_effort,
    proposal_label,
    proposal_minutes,
    recent_limit,
    recipe_dish,
    recipe_protein,
    recipe_starch,
    served_before,
    slot_max_effort,
    slot_max_minutes,
)

DAY_NAMES = {
    "fr": ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"],
    "en": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
}
MEALS = {"fr": {"lunch": "midi", "dinner": "soir"}, "en": {"lunch": "lunch", "dinner": "dinner"}}


def meal_label(cfg: AppConfig, s: Slot) -> str:
    """« jeudi 24 soir »"""
    days, meals = DAY_NAMES.get(cfg.language, DAY_NAMES["fr"]), MEALS.get(cfg.language, MEALS["fr"])
    return f"{days[s.day.weekday()]} {s.day.day} {meals[s.meal]}"


def pieces_of(db: Session) -> list[menu.Piece]:
    out = []
    for c in db.scalars(select(Component).order_by(Component.id)):
        items = [(i.name, i.quantity_per_person, i.unit) for i in c.ingredients] or [(c.name, None, "")]
        out.append(
            menu.Piece(
                id=c.id,
                name=c.name,
                category=c.category,
                ingredients=tuple(f"{i.name} {i.detail}".strip() for i in c.ingredients),
                equipment=tuple(c.equipment),
                minutes=c.minutes,
                starch=foods.starch_of(items),
                protein=foods.protein_of(items),
                year_round=c.year_round,
            )
        )
    return out


def locked(db: Session, position: int, name: str, recipe: Recipe | None, p: Proposal | None) -> menu.Locked:
    """R-MENU-01: a dish that stays, with its main starch and protein (a fixed meal without recipe: from its name)."""
    ids = tuple(p.component_ids) if p is not None and p.kind == "plate" else ()
    if recipe is not None:
        return menu.Locked(position, name, recipe_starch(recipe), recipe_protein(recipe))
    if ids:
        pieces = {x.id: x for x in pieces_of(db)}
        chosen = [pieces[i] for i in ids if i in pieces]
        starch = next((x.starch for x in chosen if x.category == "starch"), "")
        protein = next((x.protein for x in chosen if x.category == "protein"), "")
        return menu.Locked(position, name, starch, protein, ids)
    if p is not None and p.draft:
        return menu.Locked(position, name, *main_foods(p.draft))
    items: list[tuple[str, float | None, str]] = [(name, None, "")]
    return menu.Locked(position, name, foods.starch_of(items), foods.protein_of(items))


def on_table(week: Week) -> dict[int, Proposal]:
    """The dish seen on each meal that is not fixed: the one placed, else the one proposed there."""
    by_id = {p.id: p for p in week.proposals}
    planned = {p.planned_position: p for p in week.proposals if p.status == "proposed" and not p.bonus}
    out = {}
    for s in week.slots:
        if not s.covered or s.fixed or s.off_track:
            continue
        p = by_id.get(s.proposal_id) if s.proposal_id else planned.get(s.position)
        if p is not None:
            out[s.position] = p
    return out


def dish_names(db: Session, week: Week) -> dict[str, str]:
    """The menu as the AI reads it, kept to see later what changed: position (text, for JSON) -> dish."""
    fixed = {str(s.position): s.fixed for s in week.slots if s.covered and s.fixed and not s.off_track}
    return fixed | {str(k): proposal_label(db, p) for k, p in on_table(week).items()}


def brief_of(db: Session, week: Week, cfg: AppConfig) -> tuple[menu.Brief, menu.Menu]:
    """The menu on the table, for the rules and for the critics. A fixed meal is locked: nobody can change it."""
    table = on_table(week)
    last, since = served_before(db, week), recent_limit(week, cfg)
    options: dict[str, menu.Option] = {}
    chosen: menu.Menu = {}
    for position, p in table.items():
        if p.kind == "plate":
            chosen[position] = menu.Choice(component_ids=tuple(p.component_ids))
            continue
        ref = f"p{p.id}"
        chosen[position] = menu.Choice(ref=ref)
        r, draft = p.recipe, p.draft or {}
        starch, protein = (recipe_starch(r), recipe_protein(r)) if r else main_foods(draft)
        items = [f"{i['name']} {i.get('detail') or ''}".strip() for i in draft.get("ingredients", [])]
        options[ref] = menu.Option(
            ref=ref,
            kind="new" if p.source == "new" else "known",
            name=proposal_label(db, p),
            ingredients=tuple(recipe_dish(r).ingredients if r else items),
            equipment=tuple(r.equipment if r else draft.get("equipment", [])),
            minutes=proposal_minutes(p),
            effort=proposal_effort(p),
            starch=starch,
            protein=protein,
            recent=r is not None and r.id in last and last[r.id] >= since,
        )
    slots = sorted(week.slots, key=lambda s: s.position)
    brief = menu.Brief(
        meals=[
            menu.Meal(s.position, s.day, meal_label(cfg, s), slot_max_minutes(cfg, s), slot_max_effort(cfg, s))
            for s in slots
            if s.covered and not s.fixed and not s.off_track
        ],
        options=options,
        pieces={p.id: p for p in pieces_of(db)},
        locked=[
            locked(db, s.position, s.fixed, db.get(Recipe, s.fixed_recipe_id) if s.fixed_recipe_id else None, None)
            for s in slots
            if s.covered and s.fixed and not s.off_track
        ],
        rules=rules_of(cfg),
        check=check_context(db, cfg),
        language=cfg.language,
    )
    return brief, chosen


def rules_of(cfg: AppConfig) -> menu.Rules:
    return menu.Rules(
        cfg.starch_per_week, cfg.protein_per_week, cfg.component_per_week, cfg.no_starch_in_a_row, cfg.in_season
    )


SHORT_MAX = 50  # a sentence given as short form is not a title: the page gives its own
# « Dimanche 27 soir : », which the AI likes to write in front of its remark, sometimes after the app did.
MEAL_IN_FRONT = re.compile(
    r"^(?:\W*[^\W\d]+\.? \d{1,2} (?:midi|soir|lunch|dinner)\W*[:,–—-]\W*?(?=\*\*|\w|«|“))+", re.I
)


def _alone(text: str) -> str:
    """A remark without its meal in front."""
    text = MEAL_IN_FRONT.sub("", text).strip()
    return re.sub(r"\w", lambda m: m[0].upper(), text, count=1) if text[:1].isalpha() or text[:2] == "**" else text


def note(r: menu.Remark, labels: dict[int, str]) -> dict[str, Any]:
    """R-MENU-09: a remark for the week page: the meal, a few words, the explanation to read beside its day (detail,
    with ** **), and the full text that names everything, for who reads it alone."""
    text = MEAL_IN_FRONT.sub("", r.text)
    if r.position in labels:
        text = f"{labels[r.position].capitalize()} : {text}"
    short = r.short if len(r.short) <= SHORT_MAX else ""
    return {"position": r.position, "short": short, "text": text, "detail": _alone(r.detail or r.text)}


def stored(week: Week, names: dict[str, str]) -> list[dict[str, Any]]:
    """R-MENU-12: the remarks kept by the engine that still hold: the same dish is still on the meal. Those of a menu
    made before 0.8.1 do not say their dish: the rules, computed again, replace them."""
    return [
        r
        for r in week.engine_remarks
        if isinstance(r, dict)
        and "by" in r
        and (r["position"] is None or r["dish"] == names.get(str(r["position"]), ""))
    ]


def shown(db: Session, week: Week, cfg: AppConfig) -> list[dict[str, Any]]:
    """R-MENU-11, R-MENU-12: type by type (the short form), always in the same order: the rules, what may not be served
    first, then the AI. In a type, meal by meal."""
    brief, chosen = brief_of(db, week, cfg)
    labels = {m.position: m.label for m in brief.meals}
    live = [note(r, labels) for r in menu.by_hand(brief, chosen)]
    kept = [
        note(menu.Remark(r["position"], r["text"], short=r["short"], detail=r.get("detail", "")), labels)
        for r in stored(week, dish_names(db, week))
    ]
    types = list(menu.SHORT.get(cfg.language, menu.SHORT["fr"]).values())

    def rank(r: dict[str, Any]) -> tuple[int, str, bool, int]:
        known = types.index(r["short"]) if r["short"] in types else len(types)
        return known, r["short"], r["position"] is None, r["position"] or 0

    return list({r["text"]: r for r in sorted(live + kept, key=rank)}.values())
