"""Use cases on the database. Called by the API routes only (the front and MCP go through the API)."""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterator
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session, object_session

from itadaki import photos, starter
from itadaki.db import write_alone
from itadaki.domain import (
    checker,
    country,
    equipment,
    foods,
    ingredients,
    kitchen,
    plate,
    rating,
    season,
    shopping,
    tags,
    timing,
    units,
    versions,
)
from itadaki.domain.config import AppConfig, Secrets, secret_hint, slot_key
from itadaki.domain.menu import Choice
from itadaki.domain.week import (
    SlotSpec,
    SlotState,
    align_week_start,
    counter,
    initial_slot_values,
    slot_guests,
    upcoming_week_start,
    week_slots,
)
from itadaki.engine.schemas import RecipeOut
from itadaki.models import (
    RUN_ONE_MEAL,
    RUN_REVIEW,
    Component,
    ComponentIngredient,
    Discovery,
    DiscoveryRun,
    EngineRun,
    Idea,
    IngredientCategory,
    Plate,
    ProductRun,
    Proposal,
    PushSubscription,
    Recipe,
    RecipeIngredient,
    RecipeVersion,
    Setting,
    ShoppingItem,
    Slot,
    Week,
)

log = logging.getLogger("itadaki.services")
CONFIG_KEY = "app_config"
COMPONENT_CATEGORIES = plate.CATEGORIES
# R-IMPORT-01: the statuses of a dataset written before 0.8.5.
FORMER_STATUSES = {"validated": "again", "to_test": rating.DISCOVERY}


def not_found(what: str) -> HTTPException:
    return HTTPException(404, f"{what} not found")


# ---------------------------------------------------------------- configuration


def get_config(db: Session) -> AppConfig:
    row = db.get(Setting, CONFIG_KEY)
    return AppConfig.model_validate(row.value) if row else AppConfig()


def save_config(db: Session, cfg: AppConfig) -> AppConfig:
    former = get_config(db).key_targets()
    db.merge(Setting(key=CONFIG_KEY, value=cfg.model_dump(mode="json")))
    # R-EQUIP-01: recipes and components follow the spelling of the equipment list.
    # R-EQUIP-03: tags naming an item of the list become equipment.
    for item in [*db.scalars(select(Recipe)), *db.scalars(select(Component))]:
        names, tags = equipment.split_tags(item.equipment, item.tags or [], cfg.equipment)
        if names != item.equipment:
            item.equipment = names
        if tags != item.tags:
            item.tags = tags
    # R-SEC-01: a key goes away with its provider, and when the provider changes kind or address: it was given for
    # the former one.
    secrets, targets = get_secrets(db), cfg.key_targets()
    kept = {k: v for k, v in secrets.keys.items() if k in targets and targets[k] == former.get(k)}
    if kept != secrets.keys:
        db.merge(Setting(key=SECRETS_KEY, value=Secrets(keys=kept).model_dump()))
    return cfg


SECRETS_KEY = "secrets"


def get_secrets(db: Session) -> Secrets:
    row = db.get(Setting, SECRETS_KEY)
    return Secrets.model_validate(row.value) if row else Secrets()


def save_secrets(db: Session, cfg: AppConfig, changes: dict[str, str | None]) -> Secrets:
    """R-SEC-01: None keeps the stored key, "" deletes it, any other text replaces it. Only keys of configured
    providers are accepted."""
    allowed = cfg.secret_names()
    unknown = [n for n in changes if n not in allowed]
    if unknown:
        raise HTTPException(422, f"unknown key names: {unknown}")
    keys = dict(get_secrets(db).keys)
    for name, value in changes.items():
        if value is None:
            continue
        if value.strip():
            keys[name] = value.strip()
        else:
            keys.pop(name, None)
    secrets = Secrets(keys=keys)
    db.merge(Setting(key=SECRETS_KEY, value=secrets.model_dump()))
    return secrets


def secrets_status(secrets: Secrets, cfg: AppConfig) -> dict[str, dict[str, Any]]:
    """For each key the Administration asks for: whether it is set, and its last 4 characters."""
    return {n: {"set": bool(secrets.get(n)), "hint": secret_hint(secrets.get(n))} for n in cfg.secret_names()}


# ---------------------------------------------------------------- recipes


def recipe_dict(r: Recipe) -> dict[str, Any]:
    return {
        "id": r.id,
        "name": r.name,
        "base_servings": r.base_servings,
        "ingredients": [
            {"name": i.name, "quantity": i.quantity, "unit": i.unit, "detail": i.detail} for i in r.ingredients
        ],
        "steps": r.steps,
        "tags": r.tags,
        "equipment": r.equipment,
        "status": r.status,
        "notes": r.notes,
        "source_url": r.source_url,
        "origin": r.origin,
        "photo_url": photos.url_of(r.photo),
        "country": r.country,
        "prep_minutes": r.prep_minutes,
        "cook_minutes": r.cook_minutes,
        "effort": r.effort,  # R-EFFORT-01
        "to_change": r.to_change,  # R-RATE-01
        "description": r.description,  # R-DESC-01
        "minutes": recipe_minutes(r),
        "source_rating": r.source_rating,  # R-DISC-03: of the page it comes from
        "source_reviews": r.source_reviews,
        "original_name": r.original_name,
        "main_starch": r.main_starch,  # R-FOOD-01: set by hand, "" = automatic
        "main_protein": r.main_protein,
        "starch": recipe_starch(r),
        "protein": recipe_protein(r),
        "side_missing": side_missing(_amounts(r), recipe_starch(r)),  # R-DISH-01
        "created_at": r.created_at,
        "updated_at": r.updated_at,
    }


def recipe_minutes(r: Recipe) -> int | None:
    """R-TIME-01"""
    return timing.total_minutes(r.prep_minutes, r.cook_minutes)


def side_missing(items: list[foods.Amount], starch: str) -> bool:
    """R-DISH-01: a recipe is a whole dish, eaten alone: with ingredients but neither starch nor vegetable, its side
    is probably missing. Said, never refused."""
    return bool(items) and not starch and not any(season.is_vegetable(name) for name, _, _ in items)


def check_unchanged(read_at: datetime | None, current: dict[str, Any]) -> None:
    """R-MCP-02: an update made from an older reading is refused, with the item as it is now. None = not checked."""
    if read_at is not None and read_at != current["updated_at"]:
        message = "changed since it was read: start again from current"
        raise HTTPException(409, jsonable_encoder({"message": message, "current": current}))


def _amounts(r: Recipe) -> list[foods.Amount]:
    return [(i.name, i.quantity, i.unit) for i in r.ingredients]


def recipe_starch(r: Recipe) -> str:
    """R-FOOD-01"""
    return foods.starch_of(_amounts(r), r.main_starch or "")


def recipe_protein(r: Recipe) -> str:
    """R-FOOD-01"""
    return foods.protein_of(_amounts(r), r.main_protein or "")


def _name_and_detail(i: dict[str, Any]) -> dict[str, str]:
    """R-ING-01: the name is what is bought; « Carotte en julienne » is saved as « Carotte » + « en julienne »."""
    name, found = ingredients.split_detail(str(i["name"]))
    detail = str(i.get("detail") or "").strip()
    return {"name": name, "detail": ", ".join(x for x in (detail, found) if x)}


def _unit(i: dict[str, Any], quantity: str = "quantity") -> str:
    """R-UNIT-01"""
    return units.tidy(str(i.get("unit") or ""), i.get(quantity))


def apply_recipe(r: Recipe, data: dict[str, Any], catalog: list[str]) -> Recipe:
    """catalog: the equipment list of Administration (R-EQUIP-01)."""
    plain = ("name", "base_servings", "steps", "tags", "status", "notes", "source_url", "original_name")
    for key in (*plain, "main_starch", "main_protein", "effort", "to_change", "description"):
        if key in data and data[key] is not None:
            setattr(r, key, data[key])
    r.steps = kitchen.regroup(r.steps or [])  # R-STEPS-02
    wanted_equipment = data["equipment"] if data.get("equipment") is not None else (r.equipment or [])
    r.equipment, r.tags = equipment.split_tags(wanted_equipment, r.tags or [], catalog)  # R-EQUIP-01/03
    for key in ("prep_minutes", "cook_minutes"):  # R-TIME-01: None clears (unknown)
        if key in data:
            setattr(r, key, data[key])
    wanted = data["country"] if data.get("country") is not None else (r.country or "")
    r.country, rest = country.split_country(wanted, r.tags or [])  # R-COUNTRY-01
    r.tags = tags.tidy(rest)  # R-TAG-01
    if r.status not in rating.STATUSES:
        raise HTTPException(422, "unknown recipe status")
    if "ingredients" in data and data["ingredients"] is not None:
        r.ingredients = [
            RecipeIngredient(position=n, quantity=i.get("quantity"), unit=_unit(i), **_name_and_detail(i))
            for n, i in enumerate(data["ingredients"])
        ]
    r.updated_at = datetime.now(UTC)  # even when only its ingredients changed
    return r


# ---------------------------------------------------------------- recipe versions (R-VERSION-01)


def _main_ingredients(r: Recipe) -> list[dict[str, Any]]:
    return [{"name": i.name, "quantity": i.quantity, "unit": i.unit, "detail": i.detail} for i in r.ingredients]


def version_dict(r: Recipe, v: RecipeVersion) -> dict[str, Any]:
    return {
        "id": v.id,
        "number": v.number,
        "created_at": v.created_at,
        "base_servings": v.base_servings,
        "ingredients": v.ingredients,
        "steps": v.steps,
        "rating": v.rating,
        "comment": v.comment,
        "unread": v.unread,
        "changes": versions.compare(_main_ingredients(r), v.ingredients),
        "step_changes": _step_changes(r, v),
    }


def compare_draft(r: Recipe, drafts: list[dict[str, Any]], steps: list[str]) -> dict[str, Any]:
    """R-VERSION-02: a version being typed, line by line, against the main recipe. Nothing is saved."""
    rows, removed = versions.compare_rows(_main_ingredients(r), [{**i, **_name_and_detail(i)} for i in drafts])
    step_rows, steps_removed = versions.compare_steps(list(r.steps), steps)
    return {
        "base_servings": r.base_servings,
        "ingredients": rows,
        "ingredients_removed": removed,
        "steps": step_rows,
        "steps_removed": steps_removed,
    }


def _step_changes(r: Recipe, v: RecipeVersion) -> list[dict[str, Any]]:
    """The numbers of the steps added or changed (in the version) and removed (in the main recipe)."""
    rows, removed = versions.compare_steps(list(r.steps), list(v.steps))
    out = [{"number": n, "change": x["change"]} for n, x in enumerate(rows, 1) if x["change"]]
    return out + [{"number": x["position"] + 1, "change": "removed"} for x in removed]


def recipe_to_review(r: Recipe) -> dict[str, Any]:
    """R-REVIEW-01: what the AI reads of a recipe."""
    keys = ("name", "original_name", "description", "base_servings", "prep_minutes", "cook_minutes", "equipment")
    out = {k: getattr(r, k) for k in (*keys, "to_change", "notes", "steps")} | {"ingredients": _main_ingredients(r)}
    return out if r.status == "improve" else {**out, "to_change": ""}  # R-RATE-01: kept, but no longer to be done


def is_changed(r: Recipe, base_servings: int, items: list[dict[str, Any]], steps: list[str]) -> bool:
    """R-REVIEW-01: a proposal that says something else than the main recipe."""
    rows, removed = versions.compare_rows(_main_ingredients(r), [{**i, **_name_and_detail(i)} for i in items])
    same_steps = [s.split() for s in r.steps] == [s.split() for s in steps]
    return base_servings != r.base_servings or not same_steps or bool(removed) or any(x["change"] for x in rows)


def new_version(r: Recipe, comment: str = "") -> RecipeVersion:
    """A copy of the main recipe, numbered after the last version."""
    v = RecipeVersion(
        number=max((x.number for x in r.versions), default=1) + 1,
        base_servings=r.base_servings,
        ingredients=_main_ingredients(r),
        steps=list(r.steps),
        comment=comment,
    )
    r.versions.append(v)
    return v


def apply_version(v: RecipeVersion, data: dict[str, Any]) -> None:
    for key in ("base_servings", "steps", "comment", "unread"):
        if data.get(key) is not None:
            setattr(v, key, data[key])
    v.steps = kitchen.regroup(v.steps or [])  # R-STEPS-02
    if data.get("rating") is not None:
        if data["rating"] not in ("", *versions.RATINGS):
            raise HTTPException(422, "unknown rating")
        v.rating = data["rating"]
    if data.get("ingredients") is not None:
        v.ingredients = [
            {"quantity": i.get("quantity"), "unit": _unit(i), **_name_and_detail(i)} for i in data["ingredients"]
        ]


def promote_version(r: Recipe, v: RecipeVersion, catalog: list[str]) -> None:
    """R-VERSION-01: the version becomes the main recipe; the former main recipe is kept as a new version."""
    new_version(r, "Ancienne version principale")
    apply_recipe(r, {"base_servings": v.base_servings, "steps": v.steps, "ingredients": v.ingredients}, catalog)
    r.versions.remove(v)


def search_recipes(db: Session, query: str = "", status: str = "", tag: str = "") -> list[Recipe]:
    rows = db.scalars(select(Recipe).order_by(Recipe.name)).all()
    q = shopping.normalize_name(query)
    out = []
    for r in rows:
        if status and r.status != status:
            continue
        if tag and shopping.normalize_name(tag) not in [shopping.normalize_name(t) for t in r.tags]:
            continue
        if q:
            text = " ".join([r.name, r.original_name, *r.tags, *r.equipment, *(i.name for i in r.ingredients)])
            if q not in shopping.normalize_name(text):
                continue
        out.append(r)
    return out


def new_recipe_from_ai(db: Session, out: RecipeOut, note: str) -> Recipe:
    r = Recipe(origin="ai", status=rating.DISCOVERY, notes=note)
    apply_recipe(r, out.model_dump(), get_config(db).equipment)
    db.add(r)
    db.flush()
    return r


# ---------------------------------------------------------------- discoveries (R-DISC-01..05)


def reject_discovery(r: Recipe) -> None:
    """R-DISC-02: rejected by the family: never proposed nor searched again, like a failed recipe."""
    if r.status != rating.DISCOVERY:
        raise HTTPException(409, "this recipe is no longer a discovery")
    r.status = "failed"


PHOTOS_KEY = "photos_lightened"


def lighten_photos(sessions: Callable[[], Any], data_dir: Path) -> int:
    """R-PHOTO-04: the photos stored before 0.8.6 are made lighter, once. A former file is removed only when the base
    points to the new one: stopped halfway, no photo is lost and the next start goes on."""
    with sessions() as db:
        if db.get(Setting, PHOTOS_KEY) is not None:
            return 0
        rows = [(kind, i) for kind in (Recipe, Plate) for i in db.scalars(select(kind.id).where(kind.photo != ""))]
    done = 0
    for kind, item_id in rows:
        with sessions() as db, db.begin():
            item = db.get(kind, item_id)
            old = item.photo
            new = photos.lighten_stored(data_dir, old)
            if new is not None:
                # Not a change of the recipe: its date stays.
                db.execute(update(kind).where(kind.id == item_id).values(photo=new, updated_at=item.updated_at))
        if new is not None:
            photos.remove(data_dir, old)
            done += 1
    with sessions() as db, db.begin():
        db.merge(Setting(key=PHOTOS_KEY, value={"done": done}))
    log.info("photos_lightened", extra={"done": done, "seen": len(rows)})
    return done


def delete_recipe(db: Session, r: Recipe) -> None:
    """R-RECIPE-01: a deleted recipe leaves every week (its proposals; the meals it was placed on become free).
    R-DISC-13: its title is forgotten too: unlike a rejected dish, the discovery engine may find it again."""
    db.execute(delete(Proposal).where(Proposal.recipe_id == r.id))
    db.execute(delete(Discovery).where(Discovery.recipe_id == r.id))
    db.delete(r)
    db.flush()


# ---------------------------------------------------------------- tags (R-TAG-02)


def _tagged(db: Session) -> list[Recipe | Component]:
    return [*db.scalars(select(Recipe).order_by(Recipe.name)), *db.scalars(select(Component).order_by(Component.name))]


def list_tags(db: Session) -> list[dict[str, Any]]:
    """Every tag in use, with the recipes and components that have it."""
    found: dict[str, dict[str, Any]] = {}
    for item in _tagged(db):
        kind = "recipes" if isinstance(item, Recipe) else "components"
        for name in item.tags:
            found.setdefault(name, {"name": name, "recipes": [], "components": []})[kind].append(item.name)
    return sorted(found.values(), key=lambda x: shopping.normalize_name(x["name"]))


def alike_tags(db: Session) -> list[list[dict[str, Any]]]:
    """R-TAG-02: the groups of tags that look alike, the most used first in each: the name proposed to keep."""
    by_name = {x["name"]: x for x in list_tags(db)}
    uses = {n: len(x["recipes"]) + len(x["components"]) for n, x in by_name.items()}
    return [[by_name[n] for n in sorted(g, key=lambda n: -uses[n])] for g in tags.alike(by_name)]


def merge_tags(db: Session, gone: list[str], kept: str) -> int:
    """R-TAG-02: ``kept`` takes the place of the others everywhere. Returns how many items changed."""
    changed = 0
    for item in _tagged(db):
        merged = tags.merge(item.tags, gone, kept)
        if merged != item.tags:
            item.tags = merged
            changed += 1
    db.flush()
    return changed


# ---------------------------------------------------------------- components


def component_dict(c: Component) -> dict[str, Any]:
    return {
        "id": c.id,
        "name": c.name,
        "category": c.category,
        "preparation": c.preparation,
        "tags": c.tags,
        "equipment": c.equipment,
        "minutes": c.minutes,
        "year_round": c.year_round,
        "ingredients": [
            {"name": i.name, "quantity_per_person": i.quantity_per_person, "unit": i.unit, "detail": i.detail}
            for i in c.ingredients
        ],
        "updated_at": c.updated_at,
    }


def apply_component(c: Component, data: dict[str, Any], catalog: list[str]) -> Component:
    """catalog: the equipment list of Administration (R-EQUIP-01)."""
    for key in ("name", "category", "preparation", "tags", "year_round"):
        if key in data and data[key] is not None:
            setattr(c, key, data[key])
    wanted_equipment = data["equipment"] if data.get("equipment") is not None else (c.equipment or [])
    c.equipment, rest = equipment.split_tags(wanted_equipment, c.tags or [], catalog)  # R-EQUIP-01/03
    c.tags = tags.tidy(rest)  # R-TAG-01
    if "minutes" in data:  # R-TIME-02: None clears (unknown)
        c.minutes = data["minutes"]
    if c.category not in COMPONENT_CATEGORIES:
        raise HTTPException(422, "unknown component category")
    if "ingredients" in data and data["ingredients"] is not None:
        c.ingredients = [
            ComponentIngredient(
                position=n,
                quantity_per_person=i.get("quantity_per_person"),
                unit=_unit(i, "quantity_per_person"),
                **_name_and_detail(i),
            )
            for n, i in enumerate(data["ingredients"])
        ]
    c.updated_at = datetime.now(UTC)  # even when only its ingredients changed
    return c


def bulk_components(db: Session, ids: list[int], category: str | None) -> int:
    """R-COMP-01: the same change on several components, all or nothing. No category = deleted."""
    rows = db.scalars(select(Component).where(Component.id.in_(ids))).all()
    if len(rows) != len(set(ids)):
        raise not_found("component")
    for c in rows:
        if category is None:
            db.delete(c)
        else:
            c.category = category
    db.flush()
    return len(rows)


def add_starter_components(db: Session, cfg: AppConfig) -> int:
    """R-PLATE-02: add the starter components whose name is not in the base yet. Returns how many were added."""
    names = {shopping.normalize_name(n) for n in db.scalars(select(Component.name))}
    added = [c for c in starter.STARTER if shopping.normalize_name(c["name"]) not in names]
    db.add_all(apply_component(Component(), c, cfg.equipment) for c in added)
    db.flush()
    return len(added)


def plate_components(db: Session, ids: list[int]) -> list[Component]:
    """R-PLATE-01: the components of a plate composed by hand, checked."""
    comps = [c for c in (db.get(Component, i) for i in ids) if c is not None]
    if not ids or len(comps) != len(ids):
        raise not_found("component")
    if len(set(ids)) != len(ids) or not plate.valid_by_hand([c.category for c in comps]):
        most = f"one protein, one starch, one sauce and {plate.VEGETABLES_MAX} different vegetables"
        raise HTTPException(422, f"a plate takes at most {most}")
    return comps


# ---------------------------------------------------------------- weeks


def get_or_create_week(db: Session, start: date, cfg: AppConfig) -> Week:
    start = align_week_start(start, cfg.week_start_day)
    week = db.scalar(select(Week).where(Week.start_date == start))
    if week is None:
        write_alone(db)  # opened twice at once: the second one finds the week of the first
        week = db.scalar(select(Week).where(Week.start_date == start))
    if week is None:
        week = Week(start_date=start)
        week.slots = [
            Slot(**initial_slot_values(cfg, s)) for s in week_slots(start, cfg.week_start_meal, cfg.slot_count)
        ]
        db.add(week)
        db.flush()
    return week


def load_week(db: Session, week_id: int) -> Week:
    week = db.get(Week, week_id)
    if week is None:
        raise not_found("week")
    return week


def slot_photo(db: Session, s: Slot) -> str:
    """R-PHOTO-01: the photo shown on a slot: the dish placed there, else its fixed recipe."""
    proposal = db.get(Proposal, s.proposal_id) if s.proposal_id else None
    if proposal is not None:
        return proposal_photo(db, proposal)
    recipe = db.get(Recipe, s.fixed_recipe_id) if s.fixed_recipe_id else None
    return photos.url_of(recipe.photo) if recipe is not None else ""


def slot_country(db: Session, s: Slot) -> str:
    """R-COUNTRY-01: the country of the dish on a meal: the dish placed, else its fixed recipe."""
    proposal = db.get(Proposal, s.proposal_id) if s.proposal_id else None
    if proposal is not None:
        return proposal_country(proposal)
    recipe = db.get(Recipe, s.fixed_recipe_id) if s.fixed_recipe_id else None
    return recipe.country if recipe is not None else ""


def proposal_country(p: Proposal) -> str:
    """R-COUNTRY-01"""
    return p.recipe.country if p.recipe else ""


def proposal_description(p: Proposal) -> str:
    """R-DESC-01: a composed plate has none: its name already lists what is in it."""
    return p.recipe.description if p.recipe else ""


def slot_description(db: Session, s: Slot) -> str:
    """R-DESC-01: of the dish placed, else of its fixed recipe."""
    proposal = db.get(Proposal, s.proposal_id) if s.proposal_id else None
    if proposal is not None:
        return proposal_description(proposal)
    recipe = db.get(Recipe, s.fixed_recipe_id) if s.fixed_recipe_id else None
    return recipe.description if recipe is not None else ""


def known_plate_of(db: Session, p: Proposal) -> Plate | None:
    """R-PLATE-04: the known plate this proposal is, if it is one."""
    found = plate_of(db, p.component_ids) if p.kind == "plate" else None
    return found if found is not None and found.status == "again" else None


def proposal_photo(db: Session, p: Proposal) -> str:
    """R-PHOTO-01: the photo of the recipe; R-PLATE-04: of the known plate, a new one has none."""
    if p.recipe:
        return photos.url_of(p.recipe.photo)
    known = known_plate_of(db, p)
    return photos.url_of(known.photo) if known is not None else ""


def proposal_minutes(p: Proposal) -> int | None:
    """R-TIME-01: time of the recipe; R-TIME-02 for a composed plate."""
    if p.kind == "plate":
        db = object_session(p)
        comps = [db.get(Component, i) for i in p.component_ids] if db is not None else []
        return plate.minutes([c.minutes for c in comps if c is not None])
    return recipe_minutes(p.recipe) if p.recipe else None


def proposal_effort(p: Proposal) -> str:
    """R-EFFORT-01"""
    if p.kind == "plate":
        return timing.PLATE_EFFORT
    return p.recipe.effort if p.recipe else ""


def slot_max_effort(cfg: AppConfig, s: Slot) -> str:
    """R-PLACE-02: the maximum effort the typical week allows for this meal."""
    return cfg.typical(slot_key(s.day.weekday(), s.meal)).max_effort


def lunchbox_source(s: Slot) -> Slot | None:
    """R-LEFT-02: the lunch taken to work is cooked with the dinner of the day before, in the same week; None = nothing
    is cooked that evening."""
    if s.meal != "lunch":
        return None
    before = s.day - timedelta(days=1)
    return next(
        (x for x in s.week.slots if x.day == before and x.meal == "dinner" and x.covered and not x.off_track), None
    )


def leftovers_for(s: Slot) -> int:
    """R-LEFT-01, R-LEFT-02: the people who eat this meal later: its leftovers, and the lunches taken the day after."""
    return s.leftovers + sum(x.lunchboxes for x in s.week.slots if x.lunchboxes and lunchbox_source(x) is s)


def eaters(cfg: AppConfig, s: Slot) -> int:
    """R-LEFT-01: the people a meal is cooked for: its guests, and those who eat it later."""
    return slot_guests(cfg, s.day, s.meal, s.guests) + leftovers_for(s)


def slot_max_minutes(cfg: AppConfig, s: Slot) -> int | None:
    """R-PLACE-02: the maximum time the typical week allows for this meal."""
    return cfg.typical(slot_key(s.day.weekday(), s.meal)).max_minutes


def proposal_label(db: Session, p: Proposal) -> str:
    if p.kind == "recipe":
        return p.recipe.name if p.recipe else "?"
    comps = [db.get(Component, i) for i in p.component_ids]
    return " + ".join(c.name for c in comps if c is not None)


def load_typical_week(week: Week, cfg: AppConfig, keep_by_hand: bool = False) -> None:
    """R-WEEK-04: reload the typical week (number of slots, covered slots, guests, fixed meals). Dishes placed on
    slots that stay covered and not fixed are kept; the others go back to the « selected, to place » list.
    R-WEEK-06: keep_by_hand leaves the slots changed by hand as they are (used when Administration is saved)."""
    specs = week_slots(week.start_date, cfg.week_start_meal, cfg.slot_count)
    existing = {(s.day, s.meal): s for s in week.slots}
    slots = []
    for spec in specs:
        values = initial_slot_values(cfg, spec)
        slot = existing.pop((spec.day, spec.meal), None)
        if slot is None:
            slots.append(Slot(**values))
            continue
        slot.position = spec.position
        if keep_by_hand and slot.by_hand:
            slots.append(slot)
            continue
        slot.by_hand = False
        slot.covered = bool(values["covered"])
        slot.profile = str(values["profile"])
        slot.leftovers = cfg.typical(spec.key).leftovers
        slot.lunchboxes = int(str(values["lunchboxes"]))
        if not keep_by_hand:
            slot.guests = None  # R-WEEK-05: back to automatic
        slot.fixed = str(values["fixed"])
        slot.fixed_recipe_id = values["fixed_recipe_id"]  # type: ignore[assignment]
        if not slot.covered or slot.fixed:
            slot.proposal_id = None
            slot.off_track = ""
        slots.append(slot)
    week.slots = slots  # slots outside the new range are deleted; their dishes go back to « kept, to place »


def is_free(s: Slot) -> bool:
    """A free meal: covered, not fixed, nothing on it."""
    return s.covered and not s.fixed and not s.proposal_id and not s.off_track


def _fits(cfg: AppConfig, p: Proposal, s: Slot) -> bool:
    """R-PLACE-02 on a free meal."""
    return is_free(s) and _under_limits(cfg, p, s)


def _under_limits(cfg: AppConfig, p: Proposal, s: Slot) -> bool:
    """R-PLACE-02: time and effort."""
    return timing.fits(proposal_minutes(p), slot_max_minutes(cfg, s)) and timing.effort_fits(
        proposal_effort(p), slot_max_effort(cfg, s)
    )


def place_one(week: Week, cfg: AppConfig, p: Proposal, planned_first: bool = True) -> bool:
    """R-PLACE-01/02 for one dish: its planned meal when free and the dish fits its time, else the first free meal,
    in time order, where it fits. False when it fits nowhere (it stays « to place »)."""
    slots = sorted(week.slots, key=lambda s: s.position)
    planned = next((s for s in slots if s.position == p.planned_position), None) if planned_first else None
    if planned is not None and _fits(cfg, p, planned):
        target: Slot | None = planned
    else:
        target = next((s for s in slots if _fits(cfg, p, s)), None)
    if target is None:
        return False
    target.proposal_id = p.id
    return True


def place_selected(week: Week, cfg: AppConfig) -> int:
    """R-PLACE-01/02: place every selected dish not placed yet: on the meal the engine planned for it when that meal
    is free and the dish fits its time, else on the first free meal, in time order, where it fits. The dishes left
    for that second pass go hardest and longest first, so the short meals stay for the short dishes. A dish
    that fits nowhere stays to place. Returns the number of dishes placed."""
    placed_ids = {s.proposal_id for s in week.slots if s.proposal_id}
    waiting = [p for p in week.proposals if p.status == "kept" and p.id not in placed_ids]
    count = 0
    later = []
    for p in waiting:
        planned = next((s for s in week.slots if s.position == p.planned_position), None)
        if planned is not None and _fits(cfg, p, planned):
            planned.proposal_id = p.id
            count += 1
        else:
            later.append(p)
    later.sort(key=lambda p: (-timing.rank(proposal_effort(p)), -(proposal_minutes(p) or 0)))
    for p in later:
        count += place_one(week, cfg, p, planned_first=False)
    return count


def select_proposal(db: Session, week: Week, cfg: AppConfig, proposal_id: int) -> bool:
    """R-PLACE-04: ✓ Select keeps the dish and places it at once (R-PLACE-01/02). Returns False when it fits
    nowhere: it is kept, « to place »."""
    set_proposal_status(db, week, proposal_id, "kept")
    p = next(x for x in week.proposals if x.id == proposal_id)
    if any(s.proposal_id == p.id for s in week.slots):
        return True
    return place_one(week, cfg, p)


def clear_pending(week: Week) -> int:
    """R-PROP-03: « Clear all » removes the proposals still waiting for a choice; placed, selected and rejected
    dishes stay. Returns how many were removed."""
    pending = [p for p in week.proposals if p.status == "proposed"]
    for p in pending:
        week.proposals.remove(p)
    return len(pending)


def clear_week(db: Session, week: Week, today: date) -> int:
    """R-WEEK-11: « Clear the menu »: a clean sheet. Placed dishes, dishes to place, proposals waiting for a choice and
    meals outside tracking go. Fixed meals, the settings of the meals and rejected dishes stay, and so does a meal of
    the past or already rated: it was eaten. No recipe is touched. 409 while the engine works on the week."""
    if db.scalar(select(EngineRun.id).where(EngineRun.week_id == week.id, EngineRun.status == "running").limit(1)):
        raise HTTPException(409, "the engine is already running for this week")
    eaten = [s for s in week.slots if s.day < today or s.rating]
    stay = {s.proposal_id for s in eaten if s.proposal_id}
    removed = 0
    for s in week.slots:
        if s not in eaten:
            removed += bool(s.off_track)
            s.proposal_id, s.off_track = None, ""
    db.flush()  # the meals are free before their dishes go
    for p in [p for p in week.proposals if p.status != "rejected" and p.id not in stay]:
        week.proposals.remove(p)
        removed += 1
    # R-MENU-12: what the AI said of the whole menu no longer holds; the remarks of a meal follow its dish.
    week.engine_remarks = [r for r in week.engine_remarks if isinstance(r, dict) and r.get("position") is not None]
    return removed


def _served_before(db: Session, week: Week) -> Iterator[tuple[date, Proposal]]:
    """The dishes placed on a meal in the weeks before this one, with their day."""
    for w in db.scalars(select(Week).where(Week.start_date < week.start_date)):
        by_id = {x.id: x for x in w.proposals}
        for s in w.slots:
            if s.proposal_id in by_id and s.rating != rating.SKIPPED:  # R-RATE-03
                yield s.day, by_id[s.proposal_id]


def served_before(db: Session, week: Week) -> tuple[dict[int, date], dict[tuple[int, ...], date]]:
    """The last day each recipe, and each plate (its sorted components), was served before this week."""
    recipes: dict[int, date] = {}
    plates: dict[tuple[int, ...], date] = {}
    for day, p in _served_before(db, week):
        if p.recipe_id:
            recipes[p.recipe_id] = max(day, recipes.get(p.recipe_id, date.min))
        elif p.kind == "plate":
            key = tuple(sorted(p.component_ids))
            plates[key] = max(day, plates.get(key, date.min))
    return recipes, plates


def recent_limit(week: Week, cfg: AppConfig) -> date:
    """R-MENU-04: a dish served on or after this day was served recently; 0 week = never."""
    return week.start_date - timedelta(weeks=cfg.recent_weeks)


def check_context(db: Session, cfg: AppConfig) -> checker.CheckContext:
    """What may never be proposed (R-CHK-01, 02, 04)."""
    return checker.CheckContext(cfg.excluded_terms(), cfg.equipment, failed_plates=rated_plates(db, "failed"))


def recipe_dish(r: Recipe) -> checker.Dish:
    names = [f"{i.name} {i.detail}".strip() for i in r.ingredients]
    return checker.Dish(r.name, names, r.equipment, r.id, r.status)


def follow_typical_week(db: Session, cfg: AppConfig, today: date) -> None:
    """R-WEEK-06: after Administration is saved, the current and coming weeks follow the typical week, except the
    meals changed by hand. Past weeks keep their history."""
    for week in db.scalars(select(Week).where(Week.start_date > today - timedelta(days=7))):
        load_typical_week(week, cfg, keep_by_hand=True)


def week_counter(week: Week) -> dict[str, int]:
    c = counter([SlotState(s.covered, s.fixed, bool(s.proposal_id or s.off_track)) for s in week.slots])
    return {"covered": c.covered, "fixed": c.fixed, "to_find": c.to_find, "placed": c.placed}


def week_dict(db: Session, week: Week) -> dict[str, Any]:
    from itadaki import remarks  # here: it is built on this module

    cfg = get_config(db)
    runs = select(EngineRun).where(EngineRun.week_id == week.id).order_by(EngineRun.id.desc()).limit(1)
    run = db.scalar(runs.where(EngineRun.requested != RUN_REVIEW))
    review = db.scalar(runs.where(EngineRun.requested == RUN_REVIEW))
    names = remarks.dish_names(db, week)
    kept = [p for p in week.proposals if p.status == "kept"]
    return {
        "id": week.id,
        "start_date": week.start_date,
        "checked_habits": week.checked_habits,
        "engine_remarks": remarks.shown(db, week, cfg),  # R-MENU-11
        "engine_review": {  # R-MENU-12: the menu read again by the AI, when asked
            "id": review.id if review else None,
            "possible": bool(remarks.on_table(week)),
            "stale": names != week.reviewed,
            "status": review.status if review else None,
            "error": review.error if review else "",
        },
        "counter": {**week_counter(week), "kept": len(kept)},
        "shopping_generated_at": week.shopping_generated_at,
        "slots": [
            {
                "id": s.id,
                "position": s.position,
                "day": s.day,
                "meal": s.meal,
                "covered": s.covered,
                "profile": s.profile,
                "guests": slot_guests(cfg, s.day, s.meal, s.guests),
                "guests_auto": s.guests is None,
                "leftovers": s.leftovers,  # R-LEFT-01
                "leftovers_for": leftovers_for(s),  # with the lunches taken the day after
                "lunchboxes": s.lunchboxes,  # R-LEFT-02
                "lunchbox_from": source.id if s.lunchboxes and (source := lunchbox_source(s)) else None,
                "max_minutes": slot_max_minutes(cfg, s),  # R-PLACE-02
                "max_effort": slot_max_effort(cfg, s),
                "event": s.event,
                "fixed": s.fixed,
                "fixed_recipe_id": s.fixed_recipe_id,
                "typical_fixed": _typical_values(cfg, s)["fixed"],  # R-WEEK-10
                "proposal_id": s.proposal_id,
                "off_track": s.off_track,
                "photo_url": slot_photo(db, s),
                "country": slot_country(db, s),  # R-COUNTRY-01: for the world tour
                "description": slot_description(db, s),
                "rating": s.rating,  # R-RATE-01
                "rating_comment": s.rating_comment,
            }
            for s in week.slots
        ],
        "proposals": [
            {
                "id": p.id,
                "kind": p.kind,
                "recipe_id": p.recipe_id,
                "recipe_status": p.recipe.status if p.recipe else None,
                "known_plate": known_plate_of(db, p) is not None,  # R-PLATE-04
                "component_ids": p.component_ids,
                "label": proposal_label(db, p),
                "country": proposal_country(p),
                "minutes": proposal_minutes(p),
                "effort": proposal_effort(p),
                "source": p.source,
                "status": p.status,
                "reason": p.reason,
                "planned_position": p.planned_position,  # R-PLACE-01: the meal planned by the engine
                "photo_url": proposal_photo(db, p),
                "description": proposal_description(p),
                "original_name": p.recipe.original_name if p.recipe else "",
            }
            for p in week.proposals
        ],
        "last_run": None
        if run is None
        else {
            "id": run.id,
            "status": run.status,
            "iterations": run.iterations,
            "error": run.error,
            # R-ENG-02: progress while it runs
            "step": run.step,
            "turn": run.iterations,
            "max_turns": run.max_turns,
            "step_started_at": run.step_started_at,
            "started_at": run.started_at,
            "finished_at": run.finished_at,
            "one_meal": run.requested == RUN_ONE_MEAL,
        },
    }


def update_slot(db: Session, week: Week, slot_id: int, data: dict[str, Any]) -> None:
    slot = next((s for s in week.slots if s.id == slot_id), None)
    if slot is None:
        raise not_found("slot")
    if data.get("profile") and get_config(db).profile(data["profile"]) is None:
        raise HTTPException(422, "unknown profile")
    if data.get("lunchboxes") and slot.meal != "lunch":
        raise HTTPException(422, "only a lunch is taken to work")
    for key in ("covered", "event", "fixed", "off_track", "profile", "leftovers", "lunchboxes"):
        if key in data and data[key] is not None:
            setattr(slot, key, data[key])
    if any(data.get(key) is not None for key in ("covered", "fixed", "profile", "leftovers", "lunchboxes")):
        slot.by_hand = True  # R-WEEK-06
    if "fixed" in data:
        _free_or_fix(get_config(db), slot, data["fixed"])
    if "guests" in data:  # R-WEEK-05: null = back to automatic
        if data["guests"] is not None and data["guests"] < 0:
            raise HTTPException(422, "guests must be >= 0")
        slot.guests = data["guests"]
    if "proposal_id" in data:
        pid = data["proposal_id"]
        if pid is None:
            slot.proposal_id = None
        else:
            p = next((x for x in week.proposals if x.id == pid), None)
            if p is None:
                raise not_found("proposal")
            # One dish on one slot: placing it elsewhere moves it. Placing a dish keeps it.
            # R-PLACE-03: moved onto a meal holding another dish, the two dishes swap meals; a dish coming from the
            # « to place » list sends the other one back there.
            source = next((o for o in week.slots if o.proposal_id == pid and o is not slot), None)
            if source is not None:
                source.proposal_id = slot.proposal_id
            if p.status != "kept":
                set_proposal_status(db, week, pid, "kept")
            slot.proposal_id = pid
            slot.off_track = ""
    if slot.off_track:
        slot.proposal_id = None
    if not slot.covered:
        slot.proposal_id = None
        slot.off_track = ""


def _typical_values(cfg: AppConfig, slot: Slot) -> dict[str, object]:
    return initial_slot_values(
        cfg, SlotSpec(slot.position, slot.day, slot.meal, slot_key(slot.day.weekday(), slot.meal))
    )


def _free_or_fix(cfg: AppConfig, slot: Slot, fixed: str | None) -> None:
    """R-WEEK-10: "" frees a fixed meal for this week only, the typical week stays as it is; None puts the fixed meal of
    the typical week back (a dish chosen meanwhile goes back to the « selected, to place » list)."""
    if fixed == "":
        slot.fixed_recipe_id = None
    if fixed is not None:
        return
    values = _typical_values(cfg, slot)
    if not values["fixed"]:
        raise HTTPException(409, "no fixed meal in the typical week")
    slot.covered = True
    slot.fixed = str(values["fixed"])
    slot.fixed_recipe_id = values["fixed_recipe_id"]  # type: ignore[assignment]
    slot.proposal_id = None
    slot.off_track = ""
    # Back to the typical week, unless something else was changed by hand.
    slot.by_hand = any(getattr(slot, key) != values[key] for key in ("profile", "leftovers", "lunchboxes"))


def set_week_guests(week: Week, guests: int | None) -> None:
    """R-WEEK-09: the same number of guests on every meal of the week, whatever was set on each; None = automatic."""
    for slot in week.slots:
        slot.guests = guests


def set_proposal_status(db: Session, week: Week, proposal_id: int, status: str, by_user: bool = True) -> None:
    """R-DISC-02: a discovery proposed by the engine and rejected by the family itself (by_user) never comes back;
    « Undo » makes it a discovery again. Taken off the menu once selected, it stays a discovery (R-PROP-01)."""
    p = next((x for x in week.proposals if x.id == proposal_id), None)
    if p is None:
        raise not_found("proposal")
    if status not in ("proposed", "kept", "rejected"):
        raise HTTPException(422, "unknown status")
    before, p.status = p.status, status
    if by_user and p.source == "new" and p.recipe is not None:
        if (before, status, p.recipe.status) == ("proposed", "rejected", rating.DISCOVERY):
            p.recipe.status = "failed"
        elif before == "rejected" and status != "rejected" and p.recipe.status == "failed":
            p.recipe.status = rating.DISCOVERY
    if status != "kept":
        for s in week.slots:
            if s.proposal_id == p.id:
                s.proposal_id = None


def _already_in_week(db: Session, week: Week, recipe_id: int | None, component_ids: list[int]) -> bool:
    """The dish is on the menu, or waiting to be placed."""
    if recipe_id is not None:
        return any(p.recipe_id == recipe_id for p in week.proposals if p.status == "kept") or any(
            s.fixed_recipe_id == recipe_id for s in week.slots if s.covered and s.fixed
        )
    key = plate.key(component_ids)
    return any(p.kind == "plate" and plate.key(p.component_ids) == key for p in week.proposals if p.status == "kept")


def add_manual_proposal(
    db: Session, week: Week, recipe_id: int | None, component_ids: list[int], once: bool = False
) -> Proposal:
    """once (R-PLACE-07, « Add to my week »): refused when the dish is already in the week."""
    if once and _already_in_week(db, week, recipe_id, component_ids):
        raise HTTPException(409, "already in this week")
    if recipe_id is not None:
        if db.get(Recipe, recipe_id) is None:
            raise not_found("recipe")
        p = Proposal(kind="recipe", recipe_id=recipe_id, source="manual", status="kept")
    else:
        plate_components(db, component_ids)
        p = Proposal(kind="plate", component_ids=component_ids, source="manual", status="kept")
    week.proposals.append(p)
    db.flush()
    return p


def change_plate(db: Session, week: Week, proposal_id: int, component_ids: list[int]) -> None:
    """R-PLATE-01: change the components of a plate; it stays where it is placed."""
    p = next((x for x in week.proposals if x.id == proposal_id), None)
    if p is None or p.kind != "plate":
        raise not_found("plate")
    plate_components(db, component_ids)
    p.component_ids = component_ids


def store_menu(
    db: Session,
    week: Week,
    menu: dict[int, Choice],
    replace_id: int | None,
    one_meal: bool,
) -> dict[str, str]:
    """Persist the engine output: one proposal per meal. one_meal: only this meal was asked, the other proposals
    stay. Returns the dishes proposed, by position."""
    if one_meal:
        if replace_id is not None and menu:  # nothing found: the dish stays
            set_proposal_status(db, week, replace_id, "rejected", by_user=False)
    else:
        # A new run replaces the proposals not kept yet; rejected ones stay, as history for the engine.
        for p in list(week.proposals):
            if p.status == "proposed":
                week.proposals.remove(p)
    for position, choice in sorted(menu.items()):
        common: dict[str, Any] = {"reason": choice.reason, "planned_position": position}  # R-PLACE-01
        r = None if choice.component_ids else db.get(Recipe, int(choice.ref[1:]))
        if choice.component_ids:
            ids = list(choice.component_ids)
            week.proposals.append(Proposal(kind="plate", component_ids=ids, source="plate", **common))
        elif r is not None:
            source = "new" if r.status == rating.DISCOVERY else "known"
            week.proposals.append(Proposal(kind="recipe", recipe=r, source=source, **common))
    db.flush()
    last = {p.planned_position: p for p in week.proposals if p.status == "proposed"}
    return {str(k): proposal_label(db, last[k]) for k in menu if k in last}


# ---------------------------------------------------------------- shopping list


def _needs_of_slot(db: Session, week: Week, slot: Slot, cfg: AppConfig) -> tuple[str, list[shopping.Need]]:
    if not slot.covered or slot.off_track:  # R-SHOP-03: meals outside tracking have no impact
        return "", []
    guests = eaters(cfg, slot)
    recipe: Recipe | None = None
    if slot.proposal_id:
        p = next((x for x in week.proposals if x.id == slot.proposal_id), None)
        if p is not None and p.kind == "plate":
            comps = [c for c in (db.get(Component, i) for i in p.component_ids) if c is not None]
            label = " + ".join(c.name for c in comps)
            categories = [c.category for c in comps]
            return label, [
                shopping.Need(i.name, shopping.per_person(i.quantity_per_person, guests, portion), i.unit, label)
                for c in comps
                for portion in [plate.portion(c.category, categories)]
                for i in c.ingredients
            ]
        recipe = p.recipe if p is not None else None
    elif slot.fixed and slot.fixed_recipe_id:
        recipe = db.get(Recipe, slot.fixed_recipe_id)
    if recipe is None:
        return "", []
    return recipe.name, [
        shopping.Need(i.name, shopping.scale(i.quantity, guests, recipe.base_servings), i.unit, recipe.name)
        for i in recipe.ingredients
    ]


# ---------------------------------------------------------------- ratings (R-RATE-01)


def dish_label(db: Session, week: Week, slot: Slot) -> str:
    """The name of the dish on a meal: placed dish, else fixed meal; "" when the meal has none."""
    p = next((x for x in week.proposals if x.id == slot.proposal_id), None) if slot.proposal_id else None
    if p is not None:
        return proposal_label(db, p)
    return slot.fixed if slot.fixed_recipe_id else ""


def rate_slot(db: Session, week: Week, slot: Slot, value: str, comment: str, now: datetime) -> None:
    """R-RATE-01: the rating of the meal; it becomes the status of the recipe, or of the plate (R-PLATE-04), unless the
    dish was eaten and rated again since (R-RATE-04)."""
    if not slot.covered or slot.off_track:  # R-SHOP-03: a meal outside tracking has no rating
        raise HTTPException(409, "this meal is not tracked")
    recipe, comps = dish_of_slot(db, week, slot)
    if recipe is None and not comps:
        raise HTTPException(409, "no dish on this meal")
    if value not in ("", rating.SKIPPED, *rating.RATINGS):
        raise HTTPException(422, "unknown rating")
    before, eaten = slot.rating, value in rating.RATINGS
    slot.rating, slot.rating_comment = value, comment.strip() if eaten else ""
    slot.rated_at = now if value else None
    dish = _dish_key(recipe, comps)
    after = _rated_after(db, slot, dish)
    # What this rating is written over: what the next one found, else the dish itself.
    now_is = after.former if after is not None and after.former else _status_of(db, recipe, comps)
    if eaten:
        if before not in rating.RATINGS or slot.former is None or slot.former["dish"] != dish:
            slot.former = None if before in rating.RATINGS else {"dish": dish, **_status(now_is)}
        new = {"status": value, "to_change": slot.rating_comment if value == "improve" else ""}
    else:  # R-RATE-03: nothing to say of the dish
        former, slot.former = slot.former, None
        # Its status was chosen by hand since: it is left as it is.
        if before not in rating.RATINGS or not former or former["dish"] != dish or now_is["status"] != before:
            return
        new = _status(former)
    if after is not None:
        if after.former:
            after.former = {"dish": dish, **new}
    elif recipe is not None:
        recipe.status, recipe.to_change = new["status"], new["to_change"]
    else:
        rate_plate(db, [c.id for c in comps], new["status"])


def _status(x: dict[str, Any]) -> dict[str, str]:
    return {"status": x["status"], "to_change": x["to_change"]}


def _status_of(db: Session, recipe: Recipe | None, comps: list[Component]) -> dict[str, str]:
    if recipe is not None:
        return {"status": recipe.status, "to_change": recipe.to_change}
    known = plate_of(db, [c.id for c in comps])
    # « improve »: a plate forgotten, like one never made
    return {"status": known.status if known is not None else "improve", "to_change": ""}


def _dish_key(recipe: Recipe | None, comps: list[Component]) -> str:
    return f"recipe {recipe.id}" if recipe is not None else f"plate {plate.key([c.id for c in comps])}"


def _rated_after(db: Session, slot: Slot, dish: str) -> Slot | None:
    """The next meal, later, where the same dish was rated."""
    rows = db.scalars(
        select(Slot).where(Slot.day >= slot.day, Slot.rating.in_(rating.RATINGS), Slot.id != slot.id)
    ).all()
    here = (slot.day, slot.meal == "dinner")
    for s in sorted(rows, key=lambda x: (x.day, x.meal == "dinner")):
        if (s.day, s.meal == "dinner") > here:
            recipe, comps = dish_of_slot(db, s.week, s)
            if (recipe is not None or comps) and _dish_key(recipe, comps) == dish:
                return s
    return None


def meals_to_rate(db: Session, today: date) -> list[dict[str, Any]]:
    """R-RATE-01: the past meals of the last 7 days with a dish, most recent first, and their rating."""
    first, last = rating.pending_window(today)
    slots = db.scalars(select(Slot).where(Slot.day >= first, Slot.day <= last)).all()
    out = []
    for s in sorted(slots, key=lambda x: (x.day, x.meal == "dinner"), reverse=True):
        if not s.covered or s.off_track:
            continue
        label = dish_label(db, s.week, s)
        if label:
            comps = dish_of_slot(db, s.week, s)[1]
            out.append(
                {
                    "week_id": s.week_id,
                    "slot_id": s.id,
                    "day": s.day,
                    "meal": s.meal,
                    "label": label,
                    "parts": [c.name for c in by_category(comps)] or [label],
                    "kind": "plate" if comps else "recipe",
                    "photo_url": slot_photo(db, s),
                    "rating": s.rating,
                    "comment": s.rating_comment,
                }
            )
    return out


def pending_ratings(db: Session, today: date) -> list[dict[str, Any]]:
    return [m for m in meals_to_rate(db, today) if not m["rating"]]


def unrated_labels_of_day(db: Session, day: date) -> list[str]:
    """R-PUSH-01: the dishes of a day's meals that have no rating yet."""
    out = []
    for s in db.scalars(select(Slot).where(Slot.day == day, Slot.rating == "").order_by(Slot.meal)).all():
        if s.covered and not s.off_track:
            label = dish_label(db, s.week, s)
            if label:
                out.append(label)
    return out


# ---------------------------------------------------------------- plates (R-PLATE-04)


def plate_of(db: Session, ids: list[int]) -> Plate | None:
    return db.scalar(select(Plate).where(Plate.key == plate.key(ids)))


def rate_plate(db: Session, ids: list[int], value: str) -> Plate:
    """The last rating of a combination wins, wherever and whenever it was served."""
    p = plate_of(db, ids)
    if p is None:
        p = Plate(key=plate.key(ids), component_ids=sorted(ids))
        db.add(p)
    p.status = value
    return p


def plate_dict(db: Session, p: Plate) -> dict[str, Any]:
    comps = by_category([c for c in (db.get(Component, i) for i in p.component_ids) if c is not None])
    return {
        "id": p.id,
        "name": " + ".join(c.name for c in comps),
        "component_ids": [c.id for c in comps],
        "status": p.status,
        "photo_url": photos.url_of(p.photo),
        "minutes": plate.minutes([c.minutes for c in comps]),
        "effort": timing.PLATE_EFFORT,
        "equipment": sorted({e for c in comps for e in c.equipment}),
        "tags": sorted({t for c in comps for t in c.tags}),
        "updated_at": p.updated_at,
    }


def by_category(comps: list[Component]) -> list[Component]:
    """Protein, starch, vegetables, sauce: a plate always reads the same way."""
    return sorted(comps, key=lambda c: (plate.CATEGORIES.index(c.category), c.name))


def change_known_plate(db: Session, p: Plate, ids: list[int]) -> None:
    plate_components(db, ids)
    other = plate_of(db, ids)
    if other is not None and other is not p:
        if other.status == "improve":  # forgotten: it gives way
            db.delete(other)
            db.flush()
        else:
            raise HTTPException(409, "this plate already exists")
    p.key, p.component_ids = plate.key(ids), sorted(ids)


def forget_plates_with(db: Session, ids: set[int]) -> list[str]:
    """The plates made with a deleted component go with it. Returns their photos, to remove from the disk."""
    gone = [p for p in db.scalars(select(Plate)) if ids & set(p.component_ids)]
    for p in gone:
        db.delete(p)
    return [p.photo for p in gone if p.photo]


def rated_plates(db: Session, status: str) -> list[tuple[int, ...]]:
    return [tuple(p.component_ids) for p in db.scalars(select(Plate).where(Plate.status == status).order_by(Plate.id))]


# ---------------------------------------------------------------- kitchen mode (R-COOK-01)


def dish_of_slot(db: Session, week: Week, slot: Slot) -> tuple[Recipe | None, list[Component]]:
    """The recipe, or the components of the composed plate, placed (or fixed) on a meal."""
    if slot.proposal_id:
        p = next((x for x in week.proposals if x.id == slot.proposal_id), None)
        if p is not None and p.kind == "plate":
            return None, [c for c in (db.get(Component, i) for i in p.component_ids) if c is not None]
        return (p.recipe if p is not None else None), []
    if slot.fixed and slot.fixed_recipe_id:
        return db.get(Recipe, slot.fixed_recipe_id), []
    return None, []


def _to_cook(
    i: RecipeIngredient | ComponentIngredient, written: float | None, quantity: float | None, factor: float
) -> dict[str, Any]:
    """An ingredient as the kitchen shows it (R-COOK-02): written, its quantity in the recipe; quantity, for the
    guests."""
    return {
        "name": i.name,
        "detail": kitchen.scale_detail(i.detail, written, i.unit, factor),
        "quantity": quantity,
        "unit": i.unit,
        "amount": kitchen.amount(quantity, i.unit, factor != 1),
    }


def kitchen_dict(recipe: Recipe | None, comps: list[Component], guests: int) -> dict[str, Any]:
    """R-COOK-01: quantities (recipe: × guests / servings; component: R-SHOP-01, R-PLATE-03), units kept. grouped: a
    composed plate, one section per component (R-COOK-03)."""
    if recipe is not None:
        base = max(recipe.base_servings, 1)
        factor = guests / base
        sections = [
            {
                "title": recipe.name,
                "ingredients": [
                    _to_cook(i, i.quantity, shopping.scale(i.quantity, guests, base), factor)
                    for i in recipe.ingredients
                ],
                "steps": kitchen.read(recipe.steps, [i.name for i in recipe.ingredients], factor),
            }
        ]
        title, photo = recipe.name, photos.url_of(recipe.photo)
    else:
        categories = [c.category for c in comps]
        sections = [
            {
                "title": c.name,
                "ingredients": [
                    _to_cook(
                        i,
                        i.quantity_per_person,
                        shopping.per_person(i.quantity_per_person, guests, plate.portion(c.category, categories)),
                        guests * plate.portion(c.category, categories),
                    )
                    for i in c.ingredients
                ],
                # Nobody says for how many people a preparation is written: its quantities are left as they are.
                "steps": kitchen.read(kitchen.regroup([c.preparation]), [i.name for i in c.ingredients]),
            }
            for c in comps
        ]
        title, photo = " + ".join(c.name for c in comps), ""
    return {
        "title": title,
        "photo_url": photo,
        "guests": guests,
        "base_servings": recipe.base_servings if recipe is not None else None,
        "grouped": recipe is None,
        "sections": sections,
    }


def category_of(db: Session, name: str) -> str:
    row = db.get(IngredientCategory, shopping.normalize_name(name))
    return row.category if row else ""


def _asked(quantity: float | None, unit: str) -> str:
    return f"{'' if quantity is None else quantity} {unit}".strip()


def generate_shopping(db: Session, week: Week, cfg: AppConfig, afresh: bool = False) -> None:
    """R-SHOP-04: the list follows the menu, and keeps what was done by hand: a line whose quantity the menu does not
    change stays as it is, deleted or corrected. afresh: the lines of the menu are made again from nothing. Notepad
    lines (typed by hand) are always kept."""
    needs: list[shopping.Need] = []
    for slot in week.slots:
        needs += _needs_of_slot(db, week, slot, cfg)[1]
    if afresh:
        week.shopping_items = [i for i in week.shopping_items if i.origin != "menu"]
        week.shopping_removed = {}
    # Lists made before 1.0.4 have no key: their name.
    known = {i.key or ingredients.key(i.name): i for i in week.shopping_items if i.origin == "menu"}
    removed, asked_now = week.shopping_removed, set()
    for line in shopping.group(needs):
        key = ingredients.key(line.name)
        asked = _asked(line.quantity, line.unit)
        asked_now.add(key)
        if removed.get(key) == asked:
            continue
        item = known.get(key)
        if item is None:
            item = ShoppingItem(name=line.name, category=category_of(db, line.name), origin="menu", asked="")
            week.shopping_items.append(item)
        if item.id is None or item.key != key or item.asked != asked:
            if item.bought and (item.unit != line.unit or (line.quantity or 0) > (item.quantity or 0)):
                item.bought = False  # R-SHOP-08: more is needed than what was bought
            item.quantity, item.unit = line.quantity, line.unit
        item.key, item.asked, item.detail = key, asked, ", ".join(line.meals)
        removed = {k: v for k, v in removed.items() if k != key}  # it is back
    week.shopping_removed = {k: v for k, v in removed.items() if k in asked_now}
    week.shopping_items = [
        i for i in week.shopping_items if i.origin != "menu" or (i.key or ingredients.key(i.name)) in asked_now
    ]
    # R-SHOP-10: « none is left » of something the menu now asks for: its line of the menu says how much.
    listed = {i.key for i in week.shopping_items if i.origin == "menu"}
    week.shopping_items = [i for i in week.shopping_items if i.origin != "notepad" or i.bought or i.key not in listed]
    list_habits(week, cfg)
    week.shopping_generated_at = datetime.now(UTC)
    db.flush()


def list_habits(week: Week, cfg: AppConfig) -> None:
    """R-SHOP-06: the habits and consumables ticked are on the list, the others are not."""
    ticked = {
        (origin, item.name): item
        for origin, items in (("habit", cfg.habits), ("consumable", cfg.consumables))
        for item in items
        if item.name in week.checked_habits
    }
    week.shopping_items = [
        i
        for i in week.shopping_items
        if i.origin not in ("habit", "consumable") or (i.origin, i.key or i.name) in ticked
    ]
    listed = {(i.origin, i.key or i.name) for i in week.shopping_items}
    for (origin, name), item in ticked.items():
        if (origin, name) not in listed:
            week.shopping_items.append(ShoppingItem(name=name, key=name, category=item.category, origin=origin))


def delete_shopping_item(week: Week, item_id: int) -> None:
    """R-SHOP-04: a line of the menu stays deleted until the menu asks for another quantity; a habit is unticked."""
    item = next((i for i in week.shopping_items if i.id == item_id), None)
    if item is None:
        raise not_found("shopping item")
    if item.origin == "menu":  # a list made before 1.0.4 has no key: what the line says
        key, asked = (
            (item.key, item.asked) if item.key else (ingredients.key(item.name), _asked(item.quantity, item.unit))
        )
        week.shopping_removed = {**week.shopping_removed, key: asked}
    elif item.origin in ("habit", "consumable"):
        week.checked_habits = [n for n in week.checked_habits if n != (item.key or item.name)]
    week.shopping_items.remove(item)


def shopping_dict(week: Week, cfg: AppConfig) -> dict[str, Any]:
    return {
        "week_id": week.id,
        "generated_at": week.shopping_generated_at,
        "received_at": week.shopping_received_at,
        "categories": cfg.shopping_categories,
        "items": [
            {
                "id": i.id,
                "name": i.name,
                "quantity": i.quantity,
                "unit": i.unit,
                "category": i.category,
                "origin": i.origin,
                "detail": i.detail,
                "bought": i.bought,
            }
            for i in week.shopping_items
        ],
    }


def update_shopping_item(db: Session, week: Week, item_id: int, data: dict[str, Any]) -> None:
    item = next((i for i in week.shopping_items if i.id == item_id), None)
    if item is None:
        raise not_found("shopping item")
    for key in ("name", "quantity", "unit", "category", "bought"):
        if key in data:
            setattr(item, key, data[key])
    if "category" in data and item.origin == "menu":
        # The category chosen for an ingredient is remembered for the next lists.
        db.merge(IngredientCategory(name_key=shopping.normalize_name(item.name), category=item.category))


def set_bought(week: Week, item_ids: list[int], received: bool, now: datetime) -> None:
    """R-SHOP-09: the lines bought, and no other. received: the order is there, everything of it is ticked."""
    ids = set(item_ids)
    for i in week.shopping_items:
        i.bought = i.id in ids
    week.shopping_received_at = (week.shopping_received_at or now) if received else None


def week_to_order(db: Session, cfg: AppConfig, today: date) -> Week:
    """R-SHOP-10: the week of the next order: the one to plan, or the one after once its order was received."""
    week = get_or_create_week(db, upcoming_week_start(today, cfg.week_start_day), cfg)
    if week.shopping_received_at is not None:
        week = get_or_create_week(db, week.start_date + timedelta(days=7), cfg)
    return week


def listed(week: Week, name: str) -> ShoppingItem | None:
    """The line of this name still to be bought."""
    key = ingredients.key(name)
    return next((i for i in week.shopping_items if not i.bought and ingredients.key(i.name) == key), None)


def add_to_order(db: Session, week: Week, name: str, none_left: bool) -> ShoppingItem:
    """R-SHOP-10: a product for the next order; asked twice (a phone that sends again), it is there once. none_left:
    said of an ingredient: a line of the menu thought to be at home is bought after all (R-LAST-03)."""
    name = " ".join(name.split())
    key = ingredients.key(name)
    item = listed(week, name)
    if item is None:
        item = ShoppingItem(origin="notepad", name=name, category=category_of(db, name), key=key if none_left else "")
        week.shopping_items.append(item)
    db.flush()
    return item


# ---------------------------------------------------------------- import of a dataset


def import_dataset(db: Session, data: dict[str, Any]) -> dict[str, int]:
    """R-IMPORT-01: add recipes, components and ideas (skipped when the name exists) and the settings still at their
    default value; nothing already in the base is overwritten."""
    counts = {"recipes": 0, "components": 0, "ideas": 0}
    names = {shopping.normalize_name(n) for n in db.scalars(select(Recipe.name))}
    for rec in data.get("recipes", []):
        if shopping.normalize_name(rec["name"]) in names:
            continue
        status = FORMER_STATUSES.get(rec.get("status", ""), rec.get("status")) or rating.DISCOVERY
        r = apply_recipe(Recipe(origin="import"), {**rec, "status": status}, get_config(db).equipment)
        db.add(r)
        names.add(shopping.normalize_name(r.name))
        counts["recipes"] += 1
    comp_names = {shopping.normalize_name(n) for n in db.scalars(select(Component.name))}
    for comp in data.get("components", []):
        if shopping.normalize_name(comp["name"]) in comp_names:
            continue
        db.add(apply_component(Component(), comp, get_config(db).equipment))
        comp_names.add(shopping.normalize_name(comp["name"]))
        counts["components"] += 1
    idea_names = {shopping.normalize_name(n) for n in db.scalars(select(Idea.name))}
    for idea in data.get("ideas", []):
        if shopping.normalize_name(idea["name"]) in idea_names or shopping.normalize_name(idea["name"]) in names:
            continue
        db.add(Idea(name=idea["name"], note=idea.get("note", "")))
        idea_names.add(shopping.normalize_name(idea["name"]))
        counts["ideas"] += 1
    if data.get("config"):
        # R-IMPORT-01: a dataset completes, never overwrites: a setting is taken only while it has its default value.
        current, default = get_config(db).model_dump(), AppConfig().model_dump()
        taken = {k: v for k, v in data["config"].items() if k in current and current[k] == default[k]}
        save_config(db, AppConfig.model_validate({**current, **taken}))
    db.flush()
    return counts


def footer_state(db: Session, fake_llm: bool) -> dict[str, Any]:
    """R-FOOT-01: the app's own state in the footer: the AI is ready or not, the last engine run of any week."""
    run = db.scalar(select(EngineRun).where(EngineRun.requested != RUN_REVIEW).order_by(EngineRun.id.desc()).limit(1))
    last = None
    if run is not None:
        week = db.get(Week, run.week_id)
        last = {
            "status": run.status,
            "at": run.finished_at or run.started_at,
            "week_start": week.start_date if week else None,
        }
    cfg = get_config(db)
    ready = fake_llm or cfg.ai_ready(get_secrets(db))
    night = db.get(Setting, "discovery_state")
    last_auto = db.scalar(
        select(DiscoveryRun).where(DiscoveryRun.trigger == "auto").order_by(DiscoveryRun.id.desc()).limit(1)
    )
    discovery = {  # R-DISC-04: the night run: its hour, its failure until a run succeeds
        "hour": cfg.discovery_hour if cfg.discovery_enabled and ready else "",
        "error": str(night.value.get("last_error", "")) if night else "",
        "last": None if last_auto is None else {"at": last_auto.started_at, "added": last_auto.added},
    }
    reminder_state = db.get(Setting, "rating_reminder")
    devices = len(db.scalars(select(PushSubscription.id)).all())
    reminder = {  # R-PUSH-01: the scheduled task of the app: its hour, and its failure until a send succeeds
        "hour": cfg.rating_reminder if devices else "",
        "error": str(reminder_state.value.get("last_error", "")) if reminder_state else "",
    }
    checked = db.scalar(select(ProductRun).where(ProductRun.auto).order_by(ProductRun.id.desc()).limit(1))
    failed = checked is not None and checked.status == "failed"
    return {
        "ai_ready": ready,
        "last_run": last,
        "reminder": reminder,
        "review": {"error": checked.error if checked and failed else ""},  # R-CLEAN-02: the review of the night
        "discovery": discovery,
    }
