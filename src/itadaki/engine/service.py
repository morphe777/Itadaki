"""Bridge between the database and the menu engine: build the input, run in the background, store the output."""

from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import UTC, datetime
from functools import partial
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from itadaki import webpage
from itadaki.config import Settings
from itadaki.domain import timing
from itadaki.domain.checker import CheckContext
from itadaki.domain.config import AiProvider, AppConfig, Secrets, slot_key
from itadaki.domain.week import slot_guests
from itadaki.engine import websearch
from itadaki.engine.graph import EngineInput, run_engine
from itadaki.engine.llm import LLM, ClaudeLLM, OpenAICompatibleLLM
from itadaki.engine.prompts import prompt
from itadaki.engine.schemas import RecipeOut
from itadaki.models import Component, EngineRun, Idea, Recipe, Week
from itadaki.services import (
    get_config,
    get_secrets,
    new_recipe_from_ai,
    proposal_label,
    rated_plates,
    store_menu,
    week_counter,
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


def build_input(
    db: Session, week: Week, cfg: AppConfig, secrets: Secrets, replace_id: int | None, instruction: str
) -> EngineInput:
    kept = [p for p in week.proposals if p.status == "kept"]
    rejected = [proposal_label(db, p) for p in week.proposals if p.status == "rejected"]
    fixed = [s.fixed for s in week.slots if s.covered and s.fixed]
    if replace_id is not None:
        count = 1
        kept = [p for p in kept if p.id != replace_id]
    else:
        count = max(week_counter(week)["to_find"] - len(kept), 0)
    if count == 0:
        raise HTTPException(409, "no meal to find")
    kept_new = sum(1 for p in kept if p.source == "new")
    new_count = min(max(cfg.new_per_week - kept_new, 0), count)

    recipes = db.scalars(select(Recipe).where(Recipe.status != "failed").order_by(Recipe.id)).all()
    candidates = {
        r.id: {
            "id": r.id,
            "name": r.name,
            "tags": r.tags,
            "status": r.status,
            "equipment": r.equipment,
            "ingredients": [i.name for i in r.ingredients],
            "minutes": timing.total_minutes(r.prep_minutes, r.cook_minutes),  # R-TIME-01: null = unknown
            "rating": r.last_rating,  # R-RATE-01: again = to make again, good = liked, "" = not rated yet
        }
        for r in recipes
    }
    components = {
        c.id: {
            "id": c.id,
            "name": c.name,
            "category": c.category,
            "tags": c.tags,
            "equipment": c.equipment,
            "ingredients": [i.name for i in c.ingredients],
        }
        for c in db.scalars(select(Component).order_by(Component.id))
    }
    plates = rated_plates(db)  # R-RATE-01
    days = DAY_NAMES.get(cfg.language, DAY_NAMES["fr"])
    already = [proposal_label(db, p) for p in kept] + fixed
    payload: dict[str, Any] = {
        "language": cfg.language,
        "month": week.start_date.month,
        "city": cfg.city,
        "slots": [
            {
                "position": s.position,
                "day": f"{days[s.day.weekday()]} {s.day.isoformat()}",
                "meal": s.meal,
                "guests": slot_guests(cfg, s.day, s.meal, s.guests),
                "event": s.event,
                "max_minutes": cfg.typical(slot_key(s.day.weekday(), s.meal)).max_minutes,  # R-PLACE-02
            }
            for s in week.slots
            if s.covered and not s.fixed
        ],
        "instruction": instruction,
        "constraints": {
            "excluded": cfg.excluded_terms(),
            "allergies": cfg.allergies,
            "diet": cfg.diet,
            "budget_per_week": cfg.budget_per_week,
            "max_kcal_per_portion": cfg.max_kcal_per_portion,
            "equipment": cfg.equipment,
            "people": [{"name": p.name, "dislikes": p.dislikes} for p in cfg.people],
        },
        "known_ratio": cfg.known_ratio,
        "new_count": new_count,
        "candidates": list(candidates.values()),
        "components": list(components.values()),
        "already_planned": already,
        "rejected": rejected,
        "rated_plates": plates,
    }
    ctx = CheckContext(
        excluded_terms=cfg.excluded_terms(),
        equipment=cfg.equipment,
        used_labels=already,
        used_recipe_ids=[p.recipe_id for p in kept if p.recipe_id is not None],
        failed_plates=[tuple(x["component_ids"]) for x in plates if x["rating"] == "failed"],
    )
    return EngineInput(
        payload=payload,
        candidates=candidates,
        components=components,
        check_ctx=ctx,
        count=count,
        bonus_count=0 if replace_id is not None else cfg.bonus_count,
        max_iterations=cfg.max_iterations,
        prompts=cfg.prompts,
        language=cfg.language,
        claude_web_search=uses_claude_web_search(cfg),
        search=make_search(cfg, secrets),
        queries=websearch.discovery_queries(cfg.language) if new_count else [],
    )


def start_run(sessions: Callable[[], Any], week_id: int, replace_id: int | None, instruction: str) -> int:
    """Record the run in its own transaction, committed before the background job starts."""
    with sessions() as db, db.begin():
        running = db.scalar(select(EngineRun).where(EngineRun.week_id == week_id, EngineRun.status == "running"))
        if running is not None:
            raise HTTPException(409, "the engine is already running for this week")
        run = EngineRun(week_id=week_id, instruction=instruction, requested=0 if replace_id is None else 1)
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


def execute_run(sessions: Callable[[], Any], run_id: int, replace_id: int | None, llm: LLM) -> None:
    """Background job. Reads in one transaction, calls the AI outside any transaction, writes in another one."""
    try:
        with sessions() as db, db.begin():
            run = db.get(EngineRun, run_id)
            week = db.get(Week, run.week_id)
            cfg = get_config(db)
            inp = build_input(db, week, cfg, get_secrets(db), replace_id, run.instruction)
            run.max_turns = cfg.max_iterations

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
        on_step("save", 0)
        with sessions() as db, db.begin():
            run = db.get(EngineRun, run_id)
            week = db.get(Week, run.week_id)
            store_menu(db, week, result.menu, result.remarks, replace_id)
            run.status = "done"
            run.iterations = result.iterations
            run.remarks = result.remarks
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
