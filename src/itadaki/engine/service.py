"""Bridge between the database and the menu engine: build the input, run in the background, store the output."""

from __future__ import annotations

import logging
from collections import Counter
from collections.abc import Callable
from dataclasses import asdict
from datetime import UTC, datetime
from functools import partial
from typing import Any

import httpx
from anthropic import AnthropicError
from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from itadaki import webpage
from itadaki.config import Settings
from itadaki.domain import checker, menu, plate, rating, season, timing
from itadaki.domain.config import AiProvider, AppConfig, Secrets
from itadaki.domain.shopping import normalize_name
from itadaki.domain.week import slot_guests
from itadaki.engine import websearch
from itadaki.engine.graph import CRITICS, EngineInput, critics, describe, run_engine, share_of
from itadaki.engine.llm import LLM, ClaudeLLM, LLMError, OpenAICompatibleLLM
from itadaki.engine.prompts import prompt
from itadaki.engine.schemas import EstimateOut, EstimatesOut, PhotoRecipeOut, RecipeOut
from itadaki.models import RUN_WEEK, EngineRun, Idea, Proposal, Recipe, Slot, Week
from itadaki.remarks import brief_of, dish_names, meal_label, note, pieces_of, rules_of, stored
from itadaki.remarks import locked as locked_dish
from itadaki.services import (
    check_context,
    get_config,
    is_free,
    known_plate_of,
    leftovers_for,
    new_recipe_from_ai,
    proposal_label,
    rated_plates,
    recent_limit,
    recipe_dish,
    recipe_protein,
    recipe_starch,
    served_before,
    slot_max_effort,
    slot_max_minutes,
    store_menu,
)
from itadaki.tls import trusted

log = logging.getLogger("itadaki.engine")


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
    """R-SEARCH-01: the enabled search providers (with their key when they need one), used as R-SEARCH-04 says."""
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
    return websearch.by_mode(cfg.search_mode, searches) if searches else None


def make_image_search(cfg: AppConfig, secrets: Secrets) -> Callable[[str], list[websearch.ImageResult]] | None:
    """R-PHOTO-03: the same search providers, asked for pictures."""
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
    return websearch.by_mode(cfg.search_mode, searches) if searches else None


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
        r = httpx.get(
            f"{provider.url()}/models",
            headers={"Authorization": f"Bearer {key}"},
            params=params,
            timeout=30,
            verify=trusted(),
        )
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
        if "certificate is not valid for" in str(exc):
            raise HTTPException(502, "certificate made for another host name") from exc
        if "CERTIFICATE_VERIFY_FAILED" in str(exc):
            raise HTTPException(502, "certificate not trusted: put its authority in ca.crt (data folder)") from exc
        raise HTTPException(502, f"provider unreachable: {exc}") from exc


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
            if p.status == "proposed" and p.planned_position is not None:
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
            locked.append(locked_dish(db, s.position, s.fixed, recipe, None))
        elif (there := by_id.get(on_slot.get(s.position) or 0)) is not None and there.id != replace_id:
            locked.append(locked_dish(db, s.position, proposal_label(db, there), there.recipe, there))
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


def _profile(cfg: AppConfig, s: Slot) -> dict[str, str] | None:
    """R-WEEK-07: the profile of a meal as the AI reads it; None = normal."""
    p = cfg.profile(s.profile)
    return {"name": p.name, "instruction": p.instruction} if p is not None else None


ESTIMATED_AT_ONCE = 25  # recipes in one AI call


def estimate_missing(sessions: Callable[[], Any], llm: LLM, alive: Callable[[], None] = lambda: None) -> int:
    """R-ESTIM-01, R-DESC-01: the AI gives the times, the effort and the description nobody gave.
    Asked once: what is known is never asked nor replaced. A failure does not stop the menu. alive: raises
    when the run is over, before each call. Returns how many."""
    with sessions() as db, db.begin():
        overrides = get_config(db).prompts
        asked: list[dict[str, Any]] = []
        for r in db.scalars(select(Recipe).where(Recipe.status != "failed").order_by(Recipe.id)):
            if not r.effort or not r.description or (r.prep_minutes is None and r.cook_minutes is None):
                items = [f"{i.quantity or ''} {i.unit} {i.name} {i.detail}".strip() for i in r.ingredients]
                asked.append({"id": f"r{r.id}", "name": r.name, "ingredients": items, "steps": r.steps})
    done = 0
    for n in range(0, len(asked), ESTIMATED_AT_ONCE):
        batch = asked[n : n + ESTIMATED_AT_ONCE]
        alive()
        try:
            out = llm.structured(
                task="recipe_estimate",
                system=prompt(overrides, "recipe_estimate"),
                payload={"recipes": batch},
                schema=EstimatesOut,
            )
        except Exception:
            log.exception("estimate_failed", extra={"recipes": len(batch)})
            return done
        wanted = {x["id"] for x in batch}
        with sessions() as db, db.begin():
            for e in out.recipes:
                if e.id in wanted:
                    done += _store_estimate(db, e)
    log.info("recipes_estimated", extra={"asked": len(asked), "done": done})
    return done


def _store_estimate(db: Session, e: EstimateOut) -> int:
    """Fills only what is still unknown: the family may have answered meanwhile."""
    r = db.get(Recipe, int(e.id[1:]))
    if r is None:
        return 0
    r.effort = r.effort or e.effort
    r.description = r.description or e.description.strip()[:500]
    if r.prep_minutes is None and r.cook_minutes is None:
        r.prep_minutes, r.cook_minutes = e.prep_minutes, e.cook_minutes
    return 1


def _context(db: Session, week: Week, cfg: AppConfig, locked: list[menu.Locked]) -> dict[str, Any]:
    """What every AI knows of the week and of the family."""
    labels = {s.position: meal_label(cfg, s) for s in week.slots}
    month = week.start_date.month
    return {
        "language": cfg.language,
        "season": {"month": month, "vegetables": season.vegetables(month)},
        "city": cfg.city,
        "locked": [
            {"slot": x.position, "meal": labels[x.position], "dish": x.name, "starch": x.starch, "protein": x.protein}
            for x in locked
        ],
        "constraints": {
            "excluded": cfg.excluded_terms(),
            "diet": cfg.diet,
            "budget_per_week": cfg.budget_per_week,
            "max_kcal_per_portion": cfg.max_kcal_per_portion,
            "people": [{"name": p.name, "dislikes": p.dislikes} for p in cfg.people],
        },
        "rules": asdict(rules_of(cfg)),
        "failed_plates": [list(x) for x in rated_plates(db, "failed")],
    }


def _facts(cfg: AppConfig, s: Slot) -> dict[str, Any]:
    """What every AI knows of a meal."""
    return {
        "slot": s.position,
        "meal": meal_label(cfg, s),
        "guests": slot_guests(cfg, s.day, s.meal, s.guests),
        "event": s.event,
        "profile": _profile(cfg, s),  # R-WEEK-07
        "leftovers_for": leftovers_for(s),  # R-LEFT-01, R-LEFT-02
        "max_minutes": slot_max_minutes(cfg, s),  # R-PLACE-02
        "max_effort": slot_max_effort(cfg, s),
        "time_to_cook": timing.quiet(slot_max_minutes(cfg, s), slot_max_effort(cfg, s)),  # R-MENU-10
    }


def _shares(
    db: Session,
    cfg: AppConfig,
    meals: int,
    kept: list[Proposal],
    dishes: Counter[str],
    known_plates: int,
    compose: bool,
) -> menu.Shares:
    """R-MENU-02 for the meals to fill, what is already selected for the week deducted. dishes: how many known and new
    recipes may be served; compose: a new plate can be made."""
    plates = [p for p in kept if p.kind == "plate"]
    new = sum(1 for p in kept if p.recipe is not None and p.recipe.status == rating.DISCOVERY)
    wanted = None
    if cfg.plates_percent is not None:
        wanted = max(round(cfg.plates_percent * (meals + len(kept)) / 100) - len(plates), 0)
    fresh = sum(1 for p in plates if known_plate_of(db, p) is None)
    return menu.shares(
        meals,
        dishes["known"],
        dishes["new"],
        max(cfg.new_per_week - new, 0),
        wanted,
        known_plates,
        max(cfg.new_plates_per_week - fresh, 0) if compose else None,
    )


def build_input(
    db: Session, week: Week, cfg: AppConfig, only: int | None, replace_id: int | None, instruction: str
) -> EngineInput:
    """Step « prepare »: everything the AI chooses from, without any forbidden dish."""
    slots, locked, waiting = _meals(db, week, cfg, only, replace_id)
    if not slots:
        raise HTTPException(409, "no meal to find")
    meals = [
        menu.Meal(s.position, s.day, meal_label(cfg, s), slot_max_minutes(cfg, s), slot_max_effort(cfg, s))
        for s in slots
    ]
    ctx = check_context(db, cfg)
    (last, last_plates), since = served_before(db, week), recent_limit(week, cfg)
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
                kind="new" if r.status == rating.DISCOVERY else "known",
                name=r.name,
                ingredients=tuple(recipe_dish(r).ingredients),
                equipment=tuple(r.equipment),
                minutes=timing.total_minutes(r.prep_minutes, r.cook_minutes),
                starch=recipe_starch(r),
                protein=recipe_protein(r),
                recent=r.id in last and last[r.id] >= since,
                again=r.status == "again",
                last_served=last.get(r.id),
                effort=r.effort,
            ),
            r.status,
            {"country": r.country, "tags": r.tags, "rating": "" if r.status == rating.DISCOVERY else r.status},
        )
    pieces = []
    for piece in pieces_of(db):
        reasons = checker.forbidden(
            checker.Dish(piece.name, list(piece.ingredients), list(piece.equipment)), ctx, cfg.language
        )
        if reasons:
            dropped.append({"dish": piece.name, "reason": reasons[0]})
        else:
            pieces.append(piece)

    known = menu.shortlist([o for o in options if o.kind == "known"], meals, cfg.shortlist_size)
    new = menu.shortlist([o for o in options if o.kind == "new"], meals, cfg.shortlist_size)
    composable = menu.complete_plates(pieces)
    # R-PLATE-04: the known plates that may be served, never one already there or rejected this week.
    by_id = {p.id: p for p in pieces}
    seen = {plate.key(p.component_ids) for p in [*rejected, *kept] if p.kind == "plate"}
    seen |= {plate.key(list(x.component_ids)) for x in locked if x.component_ids}
    usable = {
        f"p{n}": ids
        for n, ids in enumerate(rated_plates(db, "again"), 1)
        if all(i in by_id for i in ids) and plate.key(list(ids)) not in seen
    }
    if not known and not new and not composable and not usable:
        raise HTTPException(409, "no dish to propose: add recipes, components or discoveries")
    on_week = [p for p in kept if p.recipe is not None or p.kind == "plate"]
    dishes = Counter({"known": len(known), "new": len(new)})
    share = _shares(db, cfg, len(meals), on_week, dishes, len(usable), composable)
    brief = menu.Brief(
        meals=meals,
        options={o.ref: o for o in [*known, *new]},
        pieces={p.id: p for p in pieces},
        locked=locked,
        rules=rules_of(cfg),
        plates=usable,
        new_max=share.new_max,
        plates_wanted=share.plates,
        new_plates_max=share.new_plates_max,
        recent_plates={k for k, day in last_plates.items() if day >= since},
        check=ctx,
        used_names=[proposal_label(db, p) for p in waiting],
        language=cfg.language,
    )
    month = week.start_date.month
    payload = {
        **_context(db, week, cfg, locked),
        "instruction": instruction,
        "replaces": next((proposal_label(db, p) for p in week.proposals if p.id == replace_id), ""),  # R-PROP-04
        "previous": [proposal_label(db, p) for p in week.proposals if p.status == "proposed" and only is None],
    }
    return EngineInput(
        brief=brief,
        payload=payload,
        meals={s.position: _facts(cfg, s) for s in slots},
        dishes=[
            {
                "ref": o.ref,
                "kind": o.kind,
                "name": o.name,
                "ingredients": list(o.ingredients),
                "minutes": o.minutes,
                "effort": o.effort,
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
        known_plates=[
            {
                "components": list(ids),
                "name": " + ".join(by_id[i].name for i in ids),
                "minutes": plate.minutes([by_id[i].minutes for i in ids]),
                "recent": ids in brief.recent_plates,
            }
            for ids in usable.values()
        ],
        max_iterations=cfg.max_iterations,
        prompts=cfg.prompts,
        dropped=dropped,
    )


def other_dish(db: Session, week: Week, cfg: AppConfig, proposal_id: int) -> None:
    """R-PROP-02: « Other dish », without AI: another dish for the same meal, by the rules of the engine. First of the
    same kind (known recipe, discovery, plate), then a known one, then a discovery; the fewest remarks wins, then the
    order of the list (R-RATE-01). Never a plate nobody made: only the AI composes. 409 when nothing fits."""
    only, replace_id = target_of(week, proposal_id, None)
    old = next(p for p in week.proposals if p.id == proposal_id)
    b = build_input(db, week, cfg, only, replace_id, "").brief
    position = b.meals[0].position
    kind = (
        "plate" if old.kind == "plate" else "new" if old.recipe and old.recipe.status == rating.DISCOVERY else "known"
    )
    order = [kind, *(k for k in ("known", "plate", "new") if k != kind)]
    best: tuple[int, int, menu.Choice] | None = None
    for c in menu.candidates(b, new_plates=False):
        trial = {position: c}
        s = menu.served(b, c)
        if s is None or menu.blocking(b, trial):
            continue
        cost = (order.index(s.kind), len(menu.wishes(b, trial)))
        if best is None or cost < best[:2]:
            best = (*cost, c)
    if best is None:
        raise HTTPException(409, "no other idea left")
    store_menu(db, week, {position: best[2]}, proposal_id, one_meal=True)


NO_STOCK = {
    "fr": "Stock de découvertes vide : menu fait avec les recettes et les assiettes.",
    "en": "No discovery in stock: menu made with the recipes and the plates.",
}
NO_STOCK_SHORT = {"fr": "Stock de découvertes vide", "en": "No discovery in stock"}


def remark_notes(inp: EngineInput, remarks: list[menu.Remark]) -> list[dict[str, Any]]:
    """R-MENU-09: the remarks left at the end of a run, with who made them."""
    labels = {m.position: m.label for m in inp.brief.meals}
    out: dict[str, dict[str, Any]] = {}
    for r in remarks:
        one = {**note(r, labels), "by": r.by}
        out.setdefault(one["text"], one)
    return list(out.values())


def _keep(notes: list[dict[str, Any]], names: dict[str, str]) -> list[dict[str, Any]]:
    """R-MENU-12: the remarks to store, each with the dish it is about. Those of the rules are computed again at each
    reading (R-MENU-11)."""
    return [{**n, "dish": names.get(str(n["position"]), "")} for n in notes if n["by"] != "check"]


def start_run(sessions: Callable[[], Any], week_id: int, instruction: str, kind: int = RUN_WEEK) -> int:
    """Record the run in its own transaction, committed before the background job starts."""
    with sessions() as db, db.begin():
        running = db.scalar(select(EngineRun).where(EngineRun.week_id == week_id, EngineRun.status == "running"))
        if running is not None:
            raise HTTPException(409, "the engine is already running for this week")
        run = EngineRun(week_id=week_id, instruction=instruction, requested=kind)
        db.add(run)
        db.flush()
        run_id: int = run.id
    return run_id


class RunCancelled(Exception):
    """R-ENG-03: the run is over for the family; its job stops as soon as it notices."""


def cancel_run(sessions: Callable[[], Any], week_id: int) -> bool:
    """R-ENG-03: the running run of the week is over at once, and another one may start. An AI call already sent cannot
    be stopped (it is paid): its answer is ignored, the menu does not change. False when nothing runs."""
    with sessions() as db, db.begin():
        done = db.execute(
            update(EngineRun)
            .where(EngineRun.week_id == week_id, EngineRun.status == "running")
            .values(status="cancelled", cancel_requested=True, finished_at=datetime.now(UTC))
        )
        return bool(done.rowcount)


def _close(db: Session, run_id: int, status: str) -> EngineRun:
    """The end of a run, before anything else is written: one statement, so that a run is either finished or
    cancelled, never both. RunCancelled when the user was faster: nothing of it is kept."""
    done = db.execute(
        update(EngineRun)
        .where(EngineRun.id == run_id, EngineRun.status == "running")
        .values(status=status, finished_at=datetime.now(UTC))
        .returning(EngineRun.id)
    )
    if done.scalar() is None:
        raise RunCancelled
    return db.get_one(EngineRun, run_id)


def _alive(sessions: Callable[[], Any], run_id: int) -> None:
    with sessions() as db:
        if db.scalar(select(EngineRun.status).where(EngineRun.id == run_id)) != "running":
            raise RunCancelled


def execute_run(
    sessions: Callable[[], Any], run_id: int, llm: LLM, only: int | None = None, replace_id: int | None = None
) -> None:
    """Background job. only: position of the single meal to fill (replace_id: the dish it had).

    Reads in one transaction, calls the AI outside any transaction, writes in another one."""
    try:
        with sessions() as db, db.begin():
            run = db.get(EngineRun, run_id)
            if run.status != "running":
                raise RunCancelled
            run.step, run.step_started_at = "prepare", datetime.now(UTC)
        estimate_missing(sessions, llm, partial(_alive, sessions, run_id))  # R-ESTIM-01
        with sessions() as db, db.begin():
            run = db.get(EngineRun, run_id)
            if run.status != "running":
                raise RunCancelled
            week = db.get(Week, run.week_id)
            cfg = get_config(db)
            inp = build_input(db, week, cfg, only, replace_id, run.instruction)
            run.max_turns = cfg.max_iterations
            stock = db.scalar(select(Recipe.id).where(Recipe.status == rating.DISCOVERY).limit(1))
            seen = dish_names(db, week)  # R-MENU-12: the dishes the AI reads around those it chooses

        def on_step(step: str, turn: int) -> None:
            """R-ENG-02: each step in its own short transaction, read by the week page while the run goes on."""
            with sessions() as db, db.begin():
                r = db.get(EngineRun, run_id)
                if r.status != "running":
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
            notes.append({"position": None, "short": short, "text": text, "by": "finish"})
        lines = [n["text"] for n in notes]
        b = inp.brief
        trace = {  # R-MENU-07
            "meals": [{"slot": m.position, "label": m.label, "max_minutes": m.max_minutes} for m in b.meals],
            "locked": [{"slot": x.position, "dish": x.name} for x in b.locked],
            "share": share_of(b),
            "offered": {
                "known": sum(1 for o in b.options.values() if o.kind == "known"),
                "new": sum(1 for o in b.options.values() if o.kind == "new"),
                "components": len(b.pieces),
                "plates": len(b.plates),
            },
            "dropped": inp.dropped,
            "turns": result.turns,
            "final": lines,
        }
        on_step("save", 0)
        with sessions() as db, db.begin():
            run = _close(db, run_id, "done")
            week = db.get(Week, run.week_id)
            others = [] if only is None else [r for r in stored(week, seen) if r["position"] != only]
            names = seen | store_menu(db, week, result.menu, replace_id, only is not None)
            week.engine_remarks = [*others, *_keep(notes, names)]
            if result.reviewed:
                week.reviewed = names
            run.iterations = result.iterations
            run.remarks, run.trace = lines, trace
    except RunCancelled:
        log.info("engine_run_cancelled", extra={"run_id": run_id})
    except Exception as exc:
        _failed(sessions, run_id, exc)


def _failed(sessions: Callable[[], Any], run_id: int, exc: Exception) -> None:
    detail = exc.detail if isinstance(exc, HTTPException) else str(exc)
    log.exception("engine_run_failed", extra={"run_id": run_id})
    try:
        with sessions() as db, db.begin():
            _close(db, run_id, "failed").error = str(detail)[:2000]
    except RunCancelled:  # an error after the cancellation concerns nobody
        log.info("engine_run_cancelled", extra={"run_id": run_id})


def execute_review(sessions: Callable[[], Any], run_id: int, llm: LLM) -> None:
    """R-MENU-12, background job: the two critics read the menu on the table; no dish changes. The family goes on
    changing the week meanwhile: each remark keeps the dish it is about, and is shown only if it is still there."""
    try:
        with sessions() as db, db.begin():
            run = db.get(EngineRun, run_id)
            run.step, run.step_started_at = "critique", datetime.now(UTC)
            week = db.get(Week, run.week_id)
            cfg = get_config(db)
            brief, chosen = brief_of(db, week, cfg)
            names = dish_names(db, week)
            payload = _context(db, week, cfg, brief.locked)
            facts = {s.position: _facts(cfg, s) for s in week.slots}
            table = [x for x in describe(brief, chosen, facts) if x["dish"] is not None]
        found = critics(llm, cfg.prompts, payload, table)
        labels = {m.position: m.label for m in brief.meals}
        notes = [{**note(r, labels), "by": r.by} for r in found]
        with sessions() as db, db.begin():
            run = _close(db, run_id, "done")
            week = db.get(Week, run.week_id)
            others = [r for r in week.engine_remarks if isinstance(r, dict) and r.get("by") not in (None, *CRITICS)]
            week.engine_remarks = [*others, *_keep(notes, names)]
            week.reviewed = names
            run.remarks = [n["text"] for n in notes]
    except RunCancelled:
        log.info("engine_run_cancelled", extra={"run_id": run_id})
    except Exception as exc:
        _failed(sessions, run_id, exc)


def interrupt_stale_runs(db: Session) -> None:
    """A run still « running » at startup was cut by a restart: mark it failed so it can be relaunched."""
    for run in db.scalars(select(EngineRun).where(EngineRun.status == "running")):
        run.status = "failed"
        run.error = "interrupted by a restart"
        run.finished_at = datetime.now(UTC)


def idea_to_recipe(db: Session, idea: Idea, cfg: AppConfig, llm: LLM) -> Recipe:
    """A kept idea becomes a full recipe written by the AI, a discovery until its meal is rated."""
    out = llm.structured(
        task="idea_to_recipe",
        system=prompt(cfg.prompts, "idea_to_recipe"),
        payload={"idea": idea.name, "note": idea.note, "excluded": cfg.excluded_terms(), "equipment": cfg.equipment},
        schema=RecipeOut,
    )
    recipe = new_recipe_from_ai(db, out, f"Écrite par l'IA depuis l'idée « {idea.name} ».")
    idea.recipe_id = recipe.id
    return recipe


def photo_to_recipe(db: Session, idea: Idea, photo: bytes, cfg: AppConfig, llm: LLM) -> Recipe:
    """R-IMPORT-03: the recipe read on the photo of an idea, a discovery. Nothing readable: the idea stays as it is."""
    try:
        out = llm.structured(
            task="photo_to_recipe",
            system=prompt(cfg.prompts, "photo_to_recipe"),
            payload={
                "idea": idea.name,
                "note": idea.note,
                "excluded": cfg.excluded_terms(),
                "equipment": cfg.equipment,
            },
            schema=PhotoRecipeOut,
            images=[photo],
        )
    except (LLMError, AnthropicError, httpx.HTTPError) as exc:  # a model that sees no picture, a provider down…
        log.exception("photo_not_read", extra={"idea_id": idea.id})
        raise HTTPException(502, "the AI could not read this photo") from exc
    if not out.readable or not out.name.strip():
        raise HTTPException(422, "no recipe found on this photo")
    recipe = new_recipe_from_ai(db, out, f"Lue par l'IA sur la photo de l'idée « {idea.name} ».")
    recipe.origin = "import"
    idea.recipe_id = recipe.id
    return recipe


def url_to_recipe(db: Session, page: webpage.Page, cfg: AppConfig, llm: LLM) -> Recipe:
    """R-IMPORT-02: the recipe of a web page, written in the normalized format by the AI, a discovery."""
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
