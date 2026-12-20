"""Bridge between the database and the menu engine: build the input, run in the background, store the output."""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import asdict
from datetime import UTC, datetime
from functools import partial
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from itadaki import webpage
from itadaki.config import Settings
from itadaki.domain import checker, foods, menu, season, timing
from itadaki.domain.config import AiProvider, AppConfig, Secrets
from itadaki.domain.shopping import normalize_name
from itadaki.domain.week import slot_guests
from itadaki.engine import websearch
from itadaki.engine.graph import EngineInput, run_engine
from itadaki.engine.llm import LLM, ClaudeLLM, OpenAICompatibleLLM
from itadaki.engine.prompts import prompt
from itadaki.engine.schemas import RecipeOut
from itadaki.models import Component, Discovery, EngineRun, Idea, Proposal, Recipe, Slot, Week
from itadaki.services import (
    check_context,
    get_config,
    is_free,
    main_foods,
    new_recipe_from_ai,
    proposal_label,
    rated_plates,
    recent_limit,
    recipe_dish,
    recipe_protein,
    recipe_starch,
    served_before,
    slot_max_minutes,
    store_menu,
)

log = logging.getLogger("itadaki.engine")

DAY_NAMES = {
    "fr": ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"],
    "en": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
}


def make_llm(settings: Settings, cfg: AppConfig, secrets: Secrets) -> LLM:
    """R-AI-02: the model chosen in Administration, with its provider's key."""
    if settings.fake_llm:
        from itadaki.engine.fake import FakeLLM

        return FakeLLM()
    provider = cfg.ai_provider()
    if provider is None or not cfg.ai_model.model:
        raise HTTPException(409, "AI model not chosen: set it in Administration")
    key = secrets.get(provider.secret_name())
    if not key:
        raise HTTPException(409, "AI provider key missing: set it in Administration")
    if provider.kind == "anthropic":
        return ClaudeLLM(cfg.ai_model.model, key)
    return OpenAICompatibleLLM(provider.url(), key, cfg.ai_model.model)


def make_search(cfg: AppConfig, secrets: Secrets) -> Callable[[str], list[websearch.WebResult]] | None:
    """R-SEARCH-01: every enabled search provider (with its key when it needs one), merged."""
    searches: list[Callable[[str], list[websearch.WebResult]]] = []
    for s in cfg.search_providers:
        key = secrets.get(s.secret_name())
        if not s.enabled or (s.needs_key() and not key):
            continue
        if s.kind == "tavily":
            searches.append(partial(websearch.tavily, key))
        elif s.kind == "brave":
            searches.append(partial(websearch.brave, key))
        else:
            searches.append(partial(websearch.searxng, s.url))
    return websearch.combined(searches) if searches else None


def make_image_search(cfg: AppConfig, secrets: Secrets) -> Callable[[str], list[websearch.ImageResult]] | None:
    """R-PHOTO-03: every enabled search provider, asked for pictures, merged."""
    searches: list[Callable[[str], list[websearch.ImageResult]]] = []
    for s in cfg.search_providers:
        key = secrets.get(s.secret_name())
        if not s.enabled or (s.needs_key() and not key):
            continue
        if s.kind == "tavily":
            searches.append(partial(websearch.tavily_images, key))
        elif s.kind == "brave":
            searches.append(partial(websearch.brave_images, key))
        else:
            searches.append(partial(websearch.searxng_images, s.url))
    return websearch.combined(searches) if searches else None


def uses_claude_web_search(cfg: AppConfig) -> bool:
    """R-SEARCH-02: Claude's own web search works only with a Claude model."""
    provider = cfg.ai_provider()
    return cfg.claude_web_search and provider is not None and provider.kind == "anthropic"


def list_models(provider: AiProvider, key: str) -> list[dict[str, str]]:
    """R-AI-02: models offered by a provider, read from its API. Anthropic: Models API (SDK models.list);
    OpenAI-compatible: GET <base>/models (data[].id); OpenRouter: only models with structured outputs."""
    if not key:
        raise HTTPException(409, "AI provider key missing: set it in Administration")
    try:
        if provider.kind == "anthropic":
            import anthropic

            client = anthropic.Anthropic(api_key=key, timeout=30)
            return [{"id": m.id, "name": m.display_name} for m in client.models.list(limit=100)]
        params = {"supported_parameters": "structured_outputs"} if provider.kind == "openrouter" else {}
        r = httpx.get(f"{provider.url()}/models", headers={"Authorization": f"Bearer {key}"}, params=params, timeout=30)
        r.raise_for_status()
        items = r.json().get("data", [])
        return sorted(
            ({"id": str(m["id"]), "name": str(m.get("name") or m["id"])} for m in items if m.get("id")),
            key=lambda m: m["name"].lower(),
        )
    except HTTPException:
        raise
    except Exception as exc:
        log.warning("list_models_failed", extra={"provider": provider.id, "error": str(exc)})
        raise HTTPException(502, f"provider unreachable: {exc}") from exc


MEALS = {"fr": {"lunch": "midi", "dinner": "soir"}, "en": {"lunch": "lunch", "dinner": "dinner"}}


def meal_label(cfg: AppConfig, s: Slot) -> str:
    """« jeudi 24 soir »"""
    days, meals = DAY_NAMES.get(cfg.language, DAY_NAMES["fr"]), MEALS.get(cfg.language, MEALS["fr"])
    return f"{days[s.day.weekday()]} {s.day.day} {meals[s.meal]}"


def _pieces(db: Session) -> list[menu.Piece]:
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


def _locked(db: Session, position: int, name: str, recipe: Recipe | None, p: Proposal | None) -> menu.Locked:
    """R-MENU-01: a dish that stays, with its main starch and protein (a fixed meal without recipe: from its name)."""
    ids = tuple(p.component_ids) if p is not None and p.kind == "plate" else ()
    if recipe is not None:
        return menu.Locked(position, name, recipe_starch(recipe), recipe_protein(recipe))
    if ids:
        pieces = {x.id: x for x in _pieces(db)}
        chosen = [pieces[i] for i in ids if i in pieces]
        starch = next((x.starch for x in chosen if x.category == "starch"), "")
        protein = next((x.protein for x in chosen if x.category == "protein"), "")
        return menu.Locked(position, name, starch, protein, ids)
    if p is not None and p.draft:
        return menu.Locked(position, name, *main_foods(p.draft))
    items: list[tuple[str, float | None, str]] = [(name, None, "")]
    return menu.Locked(position, name, foods.starch_of(items), foods.protein_of(items))


def _meals(
    db: Session, week: Week, cfg: AppConfig, only: int | None, replace_id: int | None
) -> tuple[list[Slot], list[menu.Locked], list[Proposal]]:
    """R-MENU-01: the meals to fill, the dishes locked on the others, the selected dishes waiting to be placed."""
    by_id = {p.id: p for p in week.proposals}
    on_slot = {s.position: s.proposal_id for s in week.slots if s.proposal_id}
    # R-MENU-08: a selected dish waiting to be placed (taken off a meal, or fitting nowhere) keeps no meal: a meal seen
    # free is to fill. It is only not proposed a second time.
    waiting = [p for p in week.proposals if p.status == "kept" and p.id not in on_slot.values()]
    free = [s for s in sorted(week.slots, key=lambda s: s.position) if is_free(s)]
    if only is not None:  # one meal: the proposals of the others stay, so they count
        for p in week.proposals:
            if p.status == "proposed" and not p.bonus and p.planned_position is not None:
                on_slot.setdefault(p.planned_position, p.id)
        targets = [s for s in week.slots if s.position == only and s.covered and not s.fixed and not s.off_track]
    else:
        targets = free
    wanted = {s.position for s in targets}
    locked = []
    for s in week.slots:
        if not s.covered or s.off_track or s.position in wanted:
            continue
        if s.fixed:
            recipe = db.get(Recipe, s.fixed_recipe_id) if s.fixed_recipe_id else None
            locked.append(_locked(db, s.position, s.fixed, recipe, None))
        elif (there := by_id.get(on_slot.get(s.position) or 0)) is not None and there.id != replace_id:
            locked.append(_locked(db, s.position, proposal_label(db, there), there.recipe, there))
    return targets, locked, waiting


def target_of(week: Week, replace_id: int | None, slot_id: int | None) -> tuple[int | None, int | None]:
    """(position of the only meal to fill, proposal to replace), from the dish or the meal to redo; (None, None) =
    the whole week."""
    if slot_id is not None:
        slot = next((s for s in week.slots if s.id == slot_id), None)
        if slot is None:
            raise HTTPException(404, "slot not found")
        pending = next(
            (p.id for p in week.proposals if p.status == "proposed" and p.planned_position == slot.position), None
        )
        return slot.position, slot.proposal_id or pending
    if replace_id is None:
        return None, None
    p = next((x for x in week.proposals if x.id == replace_id), None)
    if p is None:
        raise HTTPException(404, "proposal not found")
    placed = next((s.position for s in week.slots if s.proposal_id == p.id), p.planned_position)
    free = next((s.position for s in week.slots if is_free(s)), None)
    position = placed if placed is not None else free
    if position is None:
        raise HTTPException(409, "no meal to find")
    return position, p.id


def build_input(
    db: Session, week: Week, cfg: AppConfig, only: int | None, replace_id: int | None, instruction: str
) -> EngineInput:
    """Step « prepare »: everything the AI chooses from, without any forbidden dish."""
    slots, locked, waiting = _meals(db, week, cfg, only, replace_id)
    if not slots:
        raise HTTPException(409, "no meal to find")
    meals = [menu.Meal(s.position, s.day, meal_label(cfg, s), slot_max_minutes(cfg, s)) for s in slots]
    ctx = check_context(db, cfg)
    last, since = served_before(db, week), recent_limit(week, cfg)
    rejected = [p for p in week.proposals if p.status == "rejected" or p.id == replace_id]
    kept = [p for p in week.proposals if p.status == "kept" and p.id != replace_id]
    gone = {normalize_name(proposal_label(db, p)) for p in rejected}
    used = {normalize_name(x.name) for x in locked} | {normalize_name(proposal_label(db, p)) for p in waiting}
    dropped: list[dict[str, str]] = []
    options: list[menu.Option] = []
    details: dict[str, dict[str, Any]] = {}

    def offer(option: menu.Option, status: str, extra: dict[str, Any]) -> None:
        """R-MENU-03: a forbidden dish never reaches the AI; a dish rejected or already there neither."""
        dish = checker.Dish(option.name, list(option.ingredients), list(option.equipment), None, status)
        reasons = checker.forbidden(dish, ctx, cfg.language)
        if reasons:
            dropped.append({"dish": option.name, "reason": reasons[0]})
        elif normalize_name(option.name) not in gone | used:
            options.append(option)
            details[option.ref] = extra

    for r in db.scalars(select(Recipe).order_by(Recipe.id)):
        offer(
            menu.Option(
                ref=f"r{r.id}",
                kind="known",
                name=r.name,
                ingredients=tuple(recipe_dish(r).ingredients),
                equipment=tuple(r.equipment),
                minutes=timing.total_minutes(r.prep_minutes, r.cook_minutes),
                starch=recipe_starch(r),
                protein=recipe_protein(r),
                recent=r.id in last and last[r.id] >= since,
                again=r.last_rating == "again",
                last_served=last.get(r.id),
            ),
            r.status,
            {"country": r.country, "tags": r.tags, "rating": r.last_rating, "status": r.status},
        )
    for d in db.scalars(select(Discovery).where(Discovery.status == "ready").order_by(Discovery.id)):
        data = d.recipe or {}
        starch, protein = main_foods(data)
        items = data.get("ingredients", [])
        offer(
            menu.Option(
                ref=f"d{d.id}",
                kind="new",
                name=d.name,
                ingredients=tuple(f"{i['name']} {i.get('detail') or ''}".strip() for i in items),
                equipment=tuple(data.get("equipment", [])),
                minutes=timing.total_minutes(data.get("prep_minutes"), data.get("cook_minutes")),
                starch=starch,
                protein=protein,
            ),
            "to_test",
            {"country": d.country, "tags": data.get("tags", []), "rating": "", "status": "to_test"},
        )
    pieces = []
    for piece in _pieces(db):
        reasons = checker.forbidden(
            checker.Dish(piece.name, list(piece.ingredients), list(piece.equipment)), ctx, cfg.language
        )
        if reasons:
            dropped.append({"dish": piece.name, "reason": reasons[0]})
        else:
            pieces.append(piece)

    known = menu.shortlist([o for o in options if o.kind == "known"], meals, cfg.shortlist_size)
    new = menu.shortlist([o for o in options if o.kind == "new"], meals, cfg.shortlist_size)
    plates = menu.complete_plates(pieces)
    if not known and not new and not plates:
        raise HTTPException(409, "no dish to propose: add recipes, components or discoveries")
    on_week = [p for p in kept if p.recipe is not None or p.kind == "plate"]
    new_wanted, plates_wanted = menu.shares(
        len(meals),
        max(cfg.new_per_week - sum(1 for p in on_week if p.source == "new"), 0),
        max(cfg.plates_per_week - sum(1 for p in on_week if p.kind == "plate"), 0),
        len(known),
        len(new),
        plates,
    )
    brief = menu.Brief(
        meals=meals,
        options={o.ref: o for o in [*known, *new]},
        pieces={p.id: p for p in pieces},
        locked=locked,
        rules=menu.Rules(
            cfg.starch_per_week, cfg.protein_per_week, cfg.component_per_week, cfg.no_starch_in_a_row, cfg.in_season
        ),
        new_wanted=new_wanted,
        plates_wanted=plates_wanted,
        check=ctx,
        used_names=[proposal_label(db, p) for p in waiting],
        language=cfg.language,
    )
    labels = {s.position: meal_label(cfg, s) for s in week.slots}
    month = week.start_date.month
    payload: dict[str, Any] = {
        "language": cfg.language,
        "season": {"month": month, "vegetables": season.vegetables(month)},
        "city": cfg.city,
        "locked": [
            {"slot": x.position, "meal": labels[x.position], "dish": x.name, "starch": x.starch, "protein": x.protein}
            for x in locked
        ],
        "instruction": instruction,
        "constraints": {
            "excluded": cfg.excluded_terms(),
            "diet": cfg.diet,
            "budget_per_week": cfg.budget_per_week,
            "max_kcal_per_portion": cfg.max_kcal_per_portion,
            "people": [{"name": p.name, "dislikes": p.dislikes} for p in cfg.people],
        },
        "rules": asdict(brief.rules),
        "rated_plates": rated_plates(db),
        "previous": [
            proposal_label(db, p) for p in week.proposals if p.status == "proposed" and not p.bonus and only is None
        ],
    }
    return EngineInput(
        brief=brief,
        payload=payload,
        meals={
            s.position: {
                "slot": s.position,
                "meal": meal_label(cfg, s),
                "guests": slot_guests(cfg, s.day, s.meal, s.guests),
                "event": s.event,
                "profile": s.profile,  # R-WEEK-07
                "max_minutes": slot_max_minutes(cfg, s),  # R-PLACE-02
            }
            for s in slots
        },
        dishes=[
            {
                "ref": o.ref,
                "kind": o.kind,
                "name": o.name,
                "ingredients": list(o.ingredients),
                "minutes": o.minutes,
                "starch": o.starch,
                "protein": o.protein,
                "recent": o.recent,
                "out_of_season": season.out_of_season(list(o.ingredients), month),
                **details[o.ref],
            }
            for o in brief.options.values()
        ],
        components=[
            {
                "id": p.id,
                "name": p.name,
                "category": p.category,
                "minutes": p.minutes,
                "starch": p.starch,
                "protein": p.protein,
                "out_of_season": [] if p.year_round else season.out_of_season(list(p.ingredients), month),
            }
            for p in pieces
        ],
        bonus_count=0 if only is not None else cfg.bonus_count,
        max_iterations=cfg.max_iterations,
        prompts=cfg.prompts,
        dropped=dropped,
    )


NO_STOCK = {
    "fr": "Stock de découvertes vide : menu fait avec les recettes et les assiettes.",
    "en": "No discovery in stock: menu made with the recipes and the plates.",
}
NO_STOCK_SHORT = {"fr": "Stock de découvertes vide", "en": "No discovery in stock"}


def remark_notes(inp: EngineInput, remarks: list[menu.Remark]) -> list[dict[str, Any]]:
    """R-MENU-09: the remarks shown to the family: the meal, a few words, and the full text with its meal."""
    labels = {m.position: m.label for m in inp.brief.meals}
    out: dict[str, dict[str, Any]] = {}
    for r in remarks:
        text = f"{labels[r.position].capitalize()} : {r.text}" if r.position in labels else r.text
        out.setdefault(text, {"position": r.position, "short": r.short, "text": text})
    return list(out.values())


def start_run(sessions: Callable[[], Any], week_id: int, instruction: str, one_meal: bool = False) -> int:
    """Record the run in its own transaction, committed before the background job starts."""
    with sessions() as db, db.begin():
        running = db.scalar(select(EngineRun).where(EngineRun.week_id == week_id, EngineRun.status == "running"))
        if running is not None:
            raise HTTPException(409, "the engine is already running for this week")
        run = EngineRun(week_id=week_id, instruction=instruction, requested=1 if one_meal else 0)
        db.add(run)
        db.flush()
        run_id: int = run.id
    return run_id


class RunCancelled(Exception):
    """R-ENG-03: the user stopped the run; raised at the next step."""


def cancel_run(sessions: Callable[[], Any], week_id: int) -> bool:
    """R-ENG-03: ask the running run of the week to stop. It stops at its next step: an AI call already started goes
    to its end (and is paid). False when nothing runs."""
    with sessions() as db, db.begin():
        run = db.scalar(select(EngineRun).where(EngineRun.week_id == week_id, EngineRun.status == "running"))
        if run is None:
            return False
        run.cancel_requested = True
        return True


def execute_run(
    sessions: Callable[[], Any], run_id: int, llm: LLM, only: int | None = None, replace_id: int | None = None
) -> None:
    """Background job. only: position of the single meal to fill (replace_id: the dish it had).

    Reads in one transaction, calls the AI outside any transaction, writes in another one."""
    try:
        with sessions() as db, db.begin():
            run = db.get(EngineRun, run_id)
            if run.cancel_requested:
                raise RunCancelled
            run.step, run.step_started_at = "prepare", datetime.now(UTC)
            week = db.get(Week, run.week_id)
            cfg = get_config(db)
            inp = build_input(db, week, cfg, only, replace_id, run.instruction)
            run.max_turns = cfg.max_iterations
            stock = db.scalar(select(Discovery.id).where(Discovery.status == "ready").limit(1))

        def on_step(step: str, turn: int) -> None:
            """R-ENG-02: each step in its own short transaction, read by the week page while the run goes on."""
            with sessions() as db, db.begin():
                r = db.get(EngineRun, run_id)
                if r.cancel_requested:
                    raise RunCancelled
                r.step, r.step_started_at = step, datetime.now(UTC)
                if turn:
                    r.iterations = turn
            log.info("engine_step", extra={"run_id": run_id, "step": step, "turn": turn})

        inp.on_step = on_step
        result = run_engine(inp, llm)
        notes = remark_notes(inp, result.remarks)
        if only is None and cfg.new_per_week and stock is None:
            text, short = (x.get(cfg.language, x["fr"]) for x in (NO_STOCK, NO_STOCK_SHORT))
            notes.append({"position": None, "short": short, "text": text})
        lines = [n["text"] for n in notes]
        b = inp.brief
        trace = {  # R-MENU-07
            "meals": [{"slot": m.position, "label": m.label, "max_minutes": m.max_minutes} for m in b.meals],
            "locked": [{"slot": x.position, "dish": x.name} for x in b.locked],
            "share": {"discoveries": b.new_wanted, "plates": b.plates_wanted},
            "offered": {
                "known": sum(1 for o in b.options.values() if o.kind == "known"),
                "new": sum(1 for o in b.options.values() if o.kind == "new"),
                "components": len(b.pieces),
            },
            "dropped": inp.dropped,
            "turns": result.turns,
            "final": lines,
        }
        on_step("save", 0)
        with sessions() as db, db.begin():
            run = db.get(EngineRun, run_id)
            week = db.get(Week, run.week_id)
            store_menu(db, week, result.menu, result.bonus, notes, replace_id, only is not None)
            run.status = "done"
            run.iterations = result.iterations
            run.remarks, run.trace = lines, trace
            run.finished_at = datetime.now(UTC)
    except RunCancelled:
        log.info("engine_run_cancelled", extra={"run_id": run_id})
        with sessions() as db, db.begin():
            run = db.get(EngineRun, run_id)
            run.status = "cancelled"
            run.finished_at = datetime.now(UTC)
    except Exception as exc:
        detail = exc.detail if isinstance(exc, HTTPException) else str(exc)
        log.exception("engine_run_failed", extra={"run_id": run_id})
        with sessions() as db, db.begin():
            run = db.get(EngineRun, run_id)
            run.status = "failed"
            run.error = str(detail)[:2000]
            run.finished_at = datetime.now(UTC)


def interrupt_stale_runs(db: Session) -> None:
    """A run still « running » at startup was cut by a restart: mark it failed so it can be relaunched."""
    for run in db.scalars(select(EngineRun).where(EngineRun.status == "running")):
        run.status = "failed"
        run.error = "interrupted by a restart"
        run.finished_at = datetime.now(UTC)


def idea_to_recipe(db: Session, idea: Idea, cfg: AppConfig, llm: LLM) -> Recipe:
    """A kept idea becomes a full recipe written by the AI, at « to test » until the user validates it."""
    out = llm.structured(
        task="idea_to_recipe",
        system=prompt(cfg.prompts, "idea_to_recipe"),
        payload={"idea": idea.name, "note": idea.note, "excluded": cfg.excluded_terms(), "equipment": cfg.equipment},
        schema=RecipeOut,
    )
    recipe = new_recipe_from_ai(db, out, f"Écrite par l'IA depuis l'idée « {idea.name} ».")
    idea.recipe_id = recipe.id
    return recipe


def url_to_recipe(db: Session, page: webpage.Page, cfg: AppConfig, llm: LLM) -> Recipe:
    """R-IMPORT-02: the recipe of a web page, written in the normalized format by the AI, at « to test »."""
    content: dict[str, object] = {"url": page.url, "title": page.title}
    if page.recipe:
        content["recipe"] = page.recipe
    else:
        content["text"] = page.text
    out = llm.structured(
        task="url_to_recipe",
        system=prompt(cfg.prompts, "url_to_recipe"),
        payload={"page": content, "equipment": cfg.equipment},
        schema=RecipeOut,
    )
    recipe = new_recipe_from_ai(db, out, "")
    recipe.origin = "import"
    recipe.source_url = page.url
    return recipe
