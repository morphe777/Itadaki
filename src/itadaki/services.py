"""Use cases on the database. Called by the API routes only (the front and MCP go through the API)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, object_session

from itadaki import photos, starter
from itadaki.domain import (
    checker,
    country,
    equipment,
    foods,
    ideas,
    ingredients,
    kitchen,
    plate,
    rating,
    shopping,
    timing,
    versions,
)
from itadaki.domain.config import AppConfig, Secrets, secret_hint, slot_key
from itadaki.domain.menu import Choice
from itadaki.domain.week import (
    SlotState,
    align_week_start,
    counter,
    initial_slot_values,
    slot_guests,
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

CONFIG_KEY = "app_config"
COMPONENT_CATEGORIES = plate.CATEGORIES
RECIPE_STATUSES = ("validated", "to_test", "failed")


def not_found(what: str) -> HTTPException:
    return HTTPException(404, f"{what} not found")


# ---------------------------------------------------------------- configuration


def get_config(db: Session) -> AppConfig:
    row = db.get(Setting, CONFIG_KEY)
    return AppConfig.model_validate(row.value) if row else AppConfig()


def save_config(db: Session, cfg: AppConfig) -> AppConfig:
    db.merge(Setting(key=CONFIG_KEY, value=cfg.model_dump(mode="json")))
    # R-EQUIP-01: recipes and components follow the spelling of the equipment list.
    # R-EQUIP-03: tags naming an item of the list become equipment.
    for item in [*db.scalars(select(Recipe)), *db.scalars(select(Component))]:
        names, tags = equipment.split_tags(item.equipment, item.tags or [], cfg.equipment)
        if names != item.equipment:
            item.equipment = names
        if tags != item.tags:
            item.tags = tags
    # R-SEC-01: a removed provider takes its key with it.
    secrets = get_secrets(db)
    kept = {k: v for k, v in secrets.keys.items() if k in cfg.secret_names()}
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
        "last_rating": r.last_rating,  # R-RATE-01
        "original_name": r.original_name,
        "main_starch": r.main_starch,  # R-FOOD-01: set by hand, "" = automatic
        "main_protein": r.main_protein,
        "starch": recipe_starch(r),
        "protein": recipe_protein(r),
        "updated_at": r.updated_at,
    }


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


def apply_recipe(r: Recipe, data: dict[str, Any], catalog: list[str]) -> Recipe:
    """catalog: the equipment list of Administration (R-EQUIP-01)."""
    plain = ("name", "base_servings", "steps", "tags", "status", "notes", "source_url", "original_name")
    for key in (*plain, "main_starch", "main_protein", "effort"):
        if key in data and data[key] is not None:
            setattr(r, key, data[key])
    wanted_equipment = data["equipment"] if data.get("equipment") is not None else (r.equipment or [])
    r.equipment, r.tags = equipment.split_tags(wanted_equipment, r.tags or [], catalog)  # R-EQUIP-01/03
    for key in ("prep_minutes", "cook_minutes"):  # R-TIME-01: None clears (unknown)
        if key in data:
            setattr(r, key, data[key])
    wanted = data["country"] if data.get("country") is not None else (r.country or "")
    r.country, r.tags = country.split_country(wanted, r.tags or [])  # R-COUNTRY-01
    if r.status not in RECIPE_STATUSES:
        raise HTTPException(422, "unknown recipe status")
    if "ingredients" in data and data["ingredients"] is not None:
        r.ingredients = [
            RecipeIngredient(position=n, quantity=i.get("quantity"), unit=i.get("unit") or "", **_name_and_detail(i))
            for n, i in enumerate(data["ingredients"])
        ]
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
    for key in ("base_servings", "steps", "comment"):
        if data.get(key) is not None:
            setattr(v, key, data[key])
    if data.get("rating") is not None:
        if data["rating"] not in ("", *versions.RATINGS):
            raise HTTPException(422, "unknown rating")
        v.rating = data["rating"]
    if data.get("ingredients") is not None:
        v.ingredients = [
            {"quantity": i.get("quantity"), "unit": i.get("unit") or "", **_name_and_detail(i)}
            for i in data["ingredients"]
        ]


def promote_version(r: Recipe, v: RecipeVersion, catalog: list[str]) -> None:
    """R-VERSION-01: the version becomes the main recipe; the former main recipe is kept as a new version."""
    new_version(r, "Ancienne version principale")
    apply_recipe(r, {"base_servings": v.base_servings, "steps": v.steps, "ingredients": v.ingredients}, catalog)
    r.versions.remove(v)
    r.updated_at = datetime.now(UTC)  # the recipe changed even when only its ingredients did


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
    r = Recipe(origin="ai", status="to_test", notes=note)
    apply_recipe(r, out.model_dump(), get_config(db).equipment)
    db.add(r)
    db.flush()
    return r


# ---------------------------------------------------------------- discoveries (R-DISC-01..05)


def main_foods(recipe: dict[str, Any]) -> tuple[str, str]:
    """R-FOOD-01: main starch and protein of a recipe written by the AI."""
    items = [(str(i["name"]), i.get("quantity"), str(i.get("unit") or "")) for i in recipe.get("ingredients", [])]
    return foods.starch_of(items), foods.protein_of(items)


def discovery_dict(d: Discovery) -> dict[str, Any]:
    data = d.recipe or {}
    starch, protein = main_foods(data)
    return {
        "id": d.id,
        "name": d.name,
        "original_name": d.original_name,
        "country": d.country,
        "status": d.status,
        "photo_url": photos.url_of(d.photo),
        "source_url": d.source_url,
        "rating": d.rating,
        "reviews": d.reviews,
        "minutes": timing.total_minutes(data.get("prep_minutes"), data.get("cook_minutes")),
        "effort": data.get("effort") or "",
        "base_servings": data.get("base_servings"),
        "ingredients": data.get("ingredients", []),
        "steps": data.get("steps", []),
        "tags": data.get("tags", []),
        "equipment": data.get("equipment", []),
        "tips": data.get("tips", ""),
        "starch": starch,
        "protein": protein,
        "created_at": d.created_at,
    }


def use_discovery(db: Session, d: Discovery, note: str = "") -> Recipe:
    """A discovery chosen by the family enters the recipes, « to test », with its photo, its source and its original
    name; the idea it came from is marked as turned into a recipe. Used once: the same recipe is given back."""
    known = db.get(Recipe, d.recipe_id) if d.recipe_id else None
    if known is not None:
        return known
    if d.recipe is None:
        raise HTTPException(409, "this discovery has no recipe")
    tips = str(d.recipe.get("tips") or "")
    r = new_recipe_from_ai(db, RecipeOut.model_validate(d.recipe), "\n".join(x for x in (tips, note) if x))
    r.origin, r.source_url, r.original_name = "discovery", d.source_url, d.original_name
    r.photo, d.photo = d.photo, ""  # the file now belongs to the recipe
    r.country = r.country or d.country
    db.flush()
    d.status, d.recipe_id = "used", r.id
    idea = db.get(Idea, d.idea_id) if d.idea_id else None
    if idea is not None and idea.recipe_id is None:
        idea.recipe_id = r.id
    return r


def load_discovery(db: Session, discovery_id: int) -> Discovery:
    d = db.get(Discovery, discovery_id)
    if d is None:
        raise not_found("discovery")
    return d


def reject_discovery(d: Discovery) -> None:
    """R-DISC-02: rejected by the family: never proposed nor searched again."""
    if d.status != "ready":
        raise HTTPException(409, "this discovery is no longer in stock")
    d.status = "rejected"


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
    }


def apply_component(c: Component, data: dict[str, Any], catalog: list[str]) -> Component:
    """catalog: the equipment list of Administration (R-EQUIP-01)."""
    for key in ("name", "category", "preparation", "tags", "year_round"):
        if key in data and data[key] is not None:
            setattr(c, key, data[key])
    wanted_equipment = data["equipment"] if data.get("equipment") is not None else (c.equipment or [])
    c.equipment, c.tags = equipment.split_tags(wanted_equipment, c.tags or [], catalog)  # R-EQUIP-01/03
    if "minutes" in data:  # R-TIME-02: None clears (unknown)
        c.minutes = data["minutes"]
    if c.category not in COMPONENT_CATEGORIES:
        raise HTTPException(422, "unknown component category")
    if "ingredients" in data and data["ingredients"] is not None:
        c.ingredients = [
            ComponentIngredient(
                position=n,
                quantity_per_person=i.get("quantity_per_person"),
                unit=i.get("unit") or "",
                **_name_and_detail(i),
            )
            for n, i in enumerate(data["ingredients"])
        ]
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
    """R-PHOTO-01: the photo shown on a slot: the recipe placed there, else its fixed recipe."""
    proposal = db.get(Proposal, s.proposal_id) if s.proposal_id else None
    recipe = proposal.recipe if proposal is not None else None
    if recipe is None and s.fixed_recipe_id:
        recipe = db.get(Recipe, s.fixed_recipe_id)
    return photos.url_of(recipe.photo) if recipe is not None else ""


def slot_country(db: Session, s: Slot) -> str:
    """R-COUNTRY-01: the country of the dish on a meal: the dish placed, else its fixed recipe."""
    proposal = db.get(Proposal, s.proposal_id) if s.proposal_id else None
    if proposal is not None:
        return proposal_country(proposal)
    recipe = db.get(Recipe, s.fixed_recipe_id) if s.fixed_recipe_id else None
    return recipe.country if recipe is not None else ""


def proposal_country(p: Proposal) -> str:
    """R-COUNTRY-01: the country of the recipe, or of the discovery draft (its tags count too)."""
    if p.recipe:
        return p.recipe.country
    draft = p.draft or {}
    return country.split_country(str(draft.get("country") or ""), list(draft.get("tags") or []))[0]


def proposal_photo(db: Session, p: Proposal) -> str:
    """R-PHOTO-01: the photo of the recipe, or of the discovery still in stock."""
    if p.recipe:
        return photos.url_of(p.recipe.photo)
    found = db.get(Discovery, p.discovery_id) if p.discovery_id else None
    used = db.get(Recipe, found.recipe_id) if found and found.recipe_id else None  # kept in another week meanwhile
    return photos.url_of(used.photo if used else found.photo if found else "")


def proposal_original_name(db: Session, p: Proposal) -> str:
    if p.recipe:
        return p.recipe.original_name
    return str((p.draft or {}).get("original_name") or "")


def proposal_minutes(p: Proposal) -> int | None:
    """R-TIME-01: time of the dish (recipe or discovery draft); R-TIME-02 for a composed plate."""
    if p.kind == "plate":
        db = object_session(p)
        comps = [db.get(Component, i) for i in p.component_ids] if db is not None else []
        return plate.minutes([c.minutes for c in comps if c is not None])
    if p.recipe:
        return timing.total_minutes(p.recipe.prep_minutes, p.recipe.cook_minutes)
    draft = p.draft if p.kind == "recipe" and isinstance(p.draft, dict) else {}
    return timing.total_minutes(draft.get("prep_minutes"), draft.get("cook_minutes"))


def proposal_effort(p: Proposal) -> str:
    """R-EFFORT-01"""
    if p.kind == "plate":
        return timing.PLATE_EFFORT
    if p.recipe:
        return p.recipe.effort
    return str((p.draft or {}).get("effort") or "")


def slot_max_effort(cfg: AppConfig, s: Slot) -> str:
    """R-PLACE-02: the maximum effort the typical week allows for this meal."""
    return cfg.typical(slot_key(s.day.weekday(), s.meal)).max_effort


def eaters(cfg: AppConfig, s: Slot) -> int:
    """R-LEFT-01: the people a meal is cooked for: its guests, and those who eat the leftovers."""
    return slot_guests(cfg, s.day, s.meal, s.guests) + s.leftovers


def slot_max_minutes(cfg: AppConfig, s: Slot) -> int | None:
    """R-PLACE-02: the maximum time the typical week allows for this meal."""
    return cfg.typical(slot_key(s.day.weekday(), s.meal)).max_minutes


def proposal_label(db: Session, p: Proposal) -> str:
    if p.kind == "recipe":
        if p.recipe:
            return p.recipe.name
        return str(p.draft.get("name", "?")) if p.draft else "?"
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


def other_dish(db: Session, week: Week, cfg: AppConfig, proposal_id: int) -> Proposal:
    """R-PROP-02: « Other dish », without AI: the proposal is rejected and its planned meal gets the next unused
    other idea (bonus dish still proposed, not placed) that fits that meal (R-PLACE-02). 409 when there is none."""
    p = next((x for x in week.proposals if x.id == proposal_id), None)
    if p is None:
        raise not_found("proposal")
    meal = next((s for s in week.slots if s.position == p.planned_position), None)
    placed = {s.proposal_id for s in week.slots if s.proposal_id}
    spare = next(
        (
            x
            for x in week.proposals
            if x.bonus
            and x.status == "proposed"
            and x.id not in placed
            and (meal is None or _under_limits(cfg, x, meal))
        ),
        None,
    )
    if spare is None:
        raise HTTPException(409, "no other idea left")
    set_proposal_status(db, week, p.id, "rejected", by_user=False)
    spare.bonus, spare.planned_position = False, p.planned_position
    return spare


def clear_pending(week: Week) -> int:
    """R-PROP-03: « Clear all » removes the proposals still waiting for a choice; placed, selected and rejected
    dishes stay. Returns how many were removed."""
    pending = [p for p in week.proposals if p.status == "proposed"]
    for p in pending:
        week.proposals.remove(p)
    return len(pending)


def served_before(db: Session, week: Week) -> dict[int, date]:
    """The last day each recipe was served (placed on a meal) in the weeks before this one."""
    last: dict[int, date] = {}
    for w in db.scalars(select(Week).where(Week.start_date < week.start_date)):
        by_id = {x.id: x for x in w.proposals}
        for s in w.slots:
            p = by_id.get(s.proposal_id) if s.proposal_id else None
            if p is not None and p.recipe_id:
                last[p.recipe_id] = max(s.day, last.get(p.recipe_id, date.min))
    return last


def recent_limit(week: Week, cfg: AppConfig) -> date:
    """R-MENU-04: a dish served on or after this day was served recently; 0 week = never."""
    return week.start_date - timedelta(weeks=cfg.recent_weeks)


def check_context(db: Session, cfg: AppConfig) -> checker.CheckContext:
    """What may never be proposed (R-CHK-01, 02, 04)."""
    failed = [tuple(x["component_ids"]) for x in rated_plates(db) if x["rating"] == "failed"]
    return checker.CheckContext(cfg.excluded_terms(), cfg.equipment, failed_plates=failed)


def recipe_dish(r: Recipe) -> checker.Dish:
    names = [f"{i.name} {i.detail}".strip() for i in r.ingredients]
    return checker.Dish(r.name, names, r.equipment, r.id, r.status)


def top_up_ideas(db: Session, week: Week, cfg: AppConfig) -> int:
    """R-IDEAS-01: complete the other ideas of the week, up to the number of Administration, with recipes of the
    base that may be proposed."""
    waiting = [p for p in week.proposals if p.bonus and p.status == "proposed"]
    missing = cfg.ideas_total - len(waiting)
    if missing <= 0:
        return 0
    in_week = {p.recipe_id for p in week.proposals if p.recipe_id}
    in_week |= {s.fixed_recipe_id for s in week.slots if s.fixed_recipe_id}
    last, since, ctx = served_before(db, week), recent_limit(week, cfg), check_context(db, cfg)
    candidates = [
        ideas.Candidate(r.id, r.country, last.get(r.id))
        for r in db.scalars(select(Recipe))
        if r.id not in in_week
        and not (r.id in last and last[r.id] >= since)
        and not checker.forbidden(recipe_dish(r), ctx)
    ]
    countries = {proposal_country(p) for p in week.proposals if p.status != "rejected"}
    reason = "Idée prise dans les recettes." if cfg.language == "fr" else "Idea taken from the recipes."
    chosen = ideas.pick(candidates, countries, missing)
    for rid in chosen:
        week.proposals.append(Proposal(kind="recipe", recipe_id=rid, source="base", bonus=True, reason=reason))
    db.flush()
    return len(chosen)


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
                "max_minutes": slot_max_minutes(cfg, s),  # R-PLACE-02
                "max_effort": slot_max_effort(cfg, s),
                "event": s.event,
                "fixed": s.fixed,
                "fixed_recipe_id": s.fixed_recipe_id,
                "proposal_id": s.proposal_id,
                "off_track": s.off_track,
                "photo_url": slot_photo(db, s),
                "country": slot_country(db, s),  # R-COUNTRY-01: for the world tour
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
                "recipe_status": p.recipe.status if p.recipe else ("to_test" if p.draft else None),
                "draft": p.draft,
                "component_ids": p.component_ids,
                "label": proposal_label(db, p),
                "country": proposal_country(p),
                "minutes": proposal_minutes(p),
                "effort": proposal_effort(p),
                "source": p.source,
                "bonus": p.bonus,
                "status": p.status,
                "reason": p.reason,
                "planned_position": p.planned_position,  # R-PLACE-01: the meal planned by the engine
                "photo_url": proposal_photo(db, p),
                "original_name": proposal_original_name(db, p),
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
    for key in ("covered", "event", "fixed", "off_track", "profile", "leftovers"):
        if key in data and data[key] is not None:
            setattr(slot, key, data[key])
    if any(data.get(key) is not None for key in ("covered", "fixed", "profile", "leftovers")):
        slot.by_hand = True  # R-WEEK-06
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
                set_proposal_status(db, week, pid, "kept")  # R-PROP-01: a discovery enters the recipes
            slot.proposal_id = pid
            slot.off_track = ""
    if slot.off_track:
        slot.proposal_id = None
    if not slot.covered:
        slot.proposal_id = None
        slot.off_track = ""


def set_week_guests(week: Week, guests: int | None) -> None:
    """R-WEEK-09: the same number of guests on every meal of the week, whatever was set on each; None = automatic."""
    for slot in week.slots:
        slot.guests = guests


def set_proposal_status(db: Session, week: Week, proposal_id: int, status: str, by_user: bool = True) -> None:
    """by_user: the family said so itself; only then is a discovery rejected for good (R-DISC-02)."""
    p = next((x for x in week.proposals if x.id == proposal_id), None)
    if p is None:
        raise not_found("proposal")
    if status not in ("proposed", "kept", "rejected"):
        raise HTTPException(422, "unknown status")
    p.status = status
    found = db.get(Discovery, p.discovery_id) if p.discovery_id else None
    if status == "kept" and p.draft is not None and p.recipe_id is None:
        # R-PROP-01: a kept discovery enters the recipe base, « to test ».
        note = f"Proposée par le moteur de menus, semaine du {week.start_date.isoformat()}."
        if found is not None:
            p.recipe = use_discovery(db, found, note)
        else:  # a draft of a version before 0.5
            p.recipe = new_recipe_from_ai(db, RecipeOut.model_validate(p.draft), note)
        p.draft = None
    elif found is not None and by_user and found.status in ("ready", "rejected"):
        found.status = "rejected" if status == "rejected" else "ready"  # « Undo » puts it back in stock
    if status != "kept":
        for s in week.slots:
            if s.proposal_id == p.id:
                s.proposal_id = None


def add_manual_proposal(db: Session, week: Week, recipe_id: int | None, component_ids: list[int]) -> Proposal:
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
    bonus: list[str],
    replace_id: int | None,
    one_meal: bool,
) -> dict[str, str]:
    """Persist the engine output: one proposal per meal, then the other ideas. A discovery stays a draft until kept
    (R-PROP-01). one_meal: only this meal was asked, the other proposals stay.
    Returns the dishes proposed, by position."""
    if one_meal:
        if replace_id is not None and menu:  # nothing found: the dish stays
            set_proposal_status(db, week, replace_id, "rejected", by_user=False)
    else:
        # A new run replaces the proposals not kept yet; rejected ones stay, as history for the engine.
        for p in list(week.proposals):
            if p.status == "proposed":
                week.proposals.remove(p)

    def add(choice: Choice, position: int | None) -> None:
        common: dict[str, Any] = {
            "bonus": position is None,
            "reason": choice.reason,
            "planned_position": position,  # R-PLACE-01
        }
        kind, item_id = choice.ref[:1], choice.ref[1:]
        if choice.component_ids:
            ids = list(choice.component_ids)
            week.proposals.append(Proposal(kind="plate", component_ids=ids, source="plate", **common))
        elif kind == "r" and db.get(Recipe, int(item_id)) is not None:
            week.proposals.append(Proposal(kind="recipe", recipe_id=int(item_id), source="known", **common))
        elif kind == "d" and (d := db.get(Discovery, int(item_id))) is not None:
            week.proposals.append(
                Proposal(kind="recipe", draft=d.recipe, discovery_id=d.id, source="new", **common),
            )

    for position, choice in sorted(menu.items()):
        add(choice, position)
    for ref in bonus:
        add(Choice(ref=ref), None)
    db.flush()
    top_up_ideas(db, week, get_config(db))  # R-IDEAS-01
    last = {p.planned_position: p for p in week.proposals if p.status == "proposed" and not p.bonus}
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
    """R-RATE-01: the rating of the meal; the recipe keeps it as its last rating (Failed = failed recipe)."""
    if not slot.covered or slot.off_track:  # R-SHOP-03: a meal outside tracking has no rating
        raise HTTPException(409, "this meal is not tracked")
    recipe, comps = dish_of_slot(db, week, slot)
    if recipe is None and not comps:
        raise HTTPException(409, "no dish on this meal")
    if value not in ("", *rating.RATINGS):
        raise HTTPException(422, "unknown rating")
    slot.rating, slot.rating_comment = value, comment.strip()
    slot.rated_at = now if value else None
    if recipe is not None and value:
        recipe.last_rating = value
        recipe.status = rating.status_after(recipe.status, value)


def pending_ratings(db: Session, today: date) -> list[dict[str, Any]]:
    """R-RATE-01: the past meals of the last 7 days with a dish and no rating yet, most recent first."""
    first, last = rating.pending_window(today)
    slots = db.scalars(
        select(Slot).where(Slot.day >= first, Slot.day <= last, Slot.rating == "").order_by(Slot.day.desc())
    ).all()
    out = []
    for s in sorted(slots, key=lambda x: (x.day, x.meal == "dinner"), reverse=True):
        if not s.covered or s.off_track:
            continue
        label = dish_label(db, s.week, s)
        if label:
            out.append(
                {
                    "week_id": s.week_id,
                    "slot_id": s.id,
                    "day": s.day,
                    "meal": s.meal,
                    "label": label,
                    "photo_url": slot_photo(db, s),
                }
            )
    return out


def unrated_labels_of_day(db: Session, day: date) -> list[str]:
    """R-PUSH-01: the dishes of a day's meals that have no rating yet."""
    out = []
    for s in db.scalars(select(Slot).where(Slot.day == day, Slot.rating == "").order_by(Slot.meal)).all():
        if s.covered and not s.off_track:
            label = dish_label(db, s.week, s)
            if label:
                out.append(label)
    return out


def rated_plates(db: Session) -> list[dict[str, Any]]:
    """R-RATE-01: composed plates rated Failed or Make again, by combination of components (last rating wins)."""
    found: dict[tuple[int, ...], str] = {}
    rows = db.scalars(select(Slot).where(Slot.rating != "", Slot.proposal_id.is_not(None)).order_by(Slot.rated_at))
    for s in rows:
        p = db.get(Proposal, s.proposal_id)
        if p is not None and p.kind == "plate":
            found[tuple(sorted(p.component_ids))] = s.rating
    return [{"component_ids": list(k), "rating": v} for k, v in found.items() if v in ("failed", "again")]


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


def _steps(texts: list[str]) -> list[dict[str, Any]]:
    return [{"text": s, "timers": kitchen.timers(s)} for s in texts]


def kitchen_dict(recipe: Recipe | None, comps: list[Component], guests: int) -> dict[str, Any]:
    """R-COOK-01: quantities (recipe: × guests / servings; component: R-SHOP-01, R-PLATE-03), units kept."""
    if recipe is not None:
        sections = [
            {
                "title": recipe.name,
                "ingredients": [
                    {
                        "name": i.name,
                        "detail": i.detail,
                        "quantity": shopping.scale(i.quantity, guests, recipe.base_servings),
                        "unit": i.unit,
                    }
                    for i in recipe.ingredients
                ],
                "steps": _steps(recipe.steps),
            }
        ]
        title, photo, base = recipe.name, photos.url_of(recipe.photo), recipe.base_servings
    else:
        categories = [c.category for c in comps]
        sections = [
            {
                "title": c.name,
                "ingredients": [
                    {
                        "name": i.name,
                        "detail": i.detail,
                        "quantity": shopping.per_person(
                            i.quantity_per_person, guests, plate.portion(c.category, categories)
                        ),
                        "unit": i.unit,
                    }
                    for i in c.ingredients
                ],
                "steps": _steps([line for line in c.preparation.splitlines() if line.strip()]),
            }
            for c in comps
        ]
        title, photo, base = " + ".join(c.name for c in comps), "", None
    return {"title": title, "photo_url": photo, "guests": guests, "base_servings": base, "sections": sections}


def category_of(db: Session, name: str) -> str:
    row = db.get(IngredientCategory, shopping.normalize_name(name))
    return row.category if row else ""


def generate_shopping(db: Session, week: Week, cfg: AppConfig) -> None:
    """Rebuild the menu, habit and consumable lines. Notepad lines (typed by hand) are kept."""
    needs: list[shopping.Need] = []
    for slot in week.slots:
        needs += _needs_of_slot(db, week, slot, cfg)[1]
    week.shopping_items = [i for i in week.shopping_items if i.origin == "notepad"]
    for line in shopping.group(needs):
        week.shopping_items.append(
            ShoppingItem(
                name=line.name,
                quantity=line.quantity,
                unit=line.unit,
                category=category_of(db, line.name),
                origin="menu",
                detail=", ".join(line.meals),
            )
        )
    checked = set(week.checked_habits)
    for origin, items in (("habit", cfg.habits), ("consumable", cfg.consumables)):
        for item in items:
            if item.name in checked:
                week.shopping_items.append(ShoppingItem(name=item.name, category=item.category, origin=origin))
    week.shopping_generated_at = datetime.now(UTC)
    db.flush()


def shopping_dict(week: Week, cfg: AppConfig) -> dict[str, Any]:
    return {
        "week_id": week.id,
        "generated_at": week.shopping_generated_at,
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
            }
            for i in week.shopping_items
        ],
    }


def update_shopping_item(db: Session, week: Week, item_id: int, data: dict[str, Any]) -> None:
    item = next((i for i in week.shopping_items if i.id == item_id), None)
    if item is None:
        raise not_found("shopping item")
    for key in ("name", "quantity", "unit", "category"):
        if key in data:
            setattr(item, key, data[key])
    if "category" in data and item.origin == "menu":
        # The category chosen for an ingredient is remembered for the next lists.
        db.merge(IngredientCategory(name_key=shopping.normalize_name(item.name), category=item.category))


# ---------------------------------------------------------------- import of a dataset


def import_dataset(db: Session, data: dict[str, Any]) -> dict[str, int]:
    """R-IMPORT-01: add recipes, components and ideas (skipped when the name exists) and the settings still at their
    default value; nothing already in the base is overwritten."""
    counts = {"recipes": 0, "components": 0, "ideas": 0}
    names = {shopping.normalize_name(n) for n in db.scalars(select(Recipe.name))}
    for rec in data.get("recipes", []):
        if shopping.normalize_name(rec["name"]) in names:
            continue
        r = apply_recipe(Recipe(origin="import"), rec, get_config(db).equipment)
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
    return {
        "ai_ready": ready,
        "last_run": last,
        "reminder": reminder,
        "discovery": discovery,
    }
