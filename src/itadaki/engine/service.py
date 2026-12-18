"""Bridge between the database and the menu engine: build the input, run in the background, store the output."""

from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import UTC, datetime
from functools import partial
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from itadaki.config import Settings
from itadaki.domain.checker import CheckContext
from itadaki.domain.config import AppConfig, Secrets
from itadaki.engine import websearch
from itadaki.engine.graph import EngineInput, run_engine
from itadaki.engine.llm import LLM, ClaudeLLM
from itadaki.engine.prompts import prompt
from itadaki.engine.schemas import RecipeOut
from itadaki.models import Component, EngineRun, Idea, Recipe, Week
from itadaki.services import get_config, get_secrets, new_recipe_from_ai, proposal_label, store_menu, week_counter

log = logging.getLogger("itadaki.engine")

DAY_NAMES = {
    "fr": ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"],
    "en": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
}


def make_llm(settings: Settings, cfg: AppConfig, secrets: Secrets) -> LLM:
    if settings.fake_llm:
        from itadaki.engine.fake import FakeLLM

        return FakeLLM()
    if not secrets.anthropic_api_key:
        raise HTTPException(409, "Claude API key missing: set it in Administration")
    return ClaudeLLM(cfg.llm_model, secrets.anthropic_api_key)


def make_search(cfg: AppConfig, secrets: Secrets) -> Callable[[str], list[websearch.WebResult]] | None:
    if cfg.web_search == "tavily" and secrets.tavily_api_key:
        return partial(websearch.tavily, secrets.tavily_api_key)
    if cfg.web_search == "searxng" and cfg.searxng_url:
        return partial(websearch.searxng, cfg.searxng_url)
    return None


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
    days = DAY_NAMES.get(cfg.language, DAY_NAMES["fr"])
    already = [proposal_label(db, p) for p in kept] + fixed
    payload: dict[str, Any] = {
        "language": cfg.language,
        "month": week.start_date.month,
        "city": cfg.city,
        "slots": [
            {
                "day": f"{days[s.day.weekday()]} {s.day.isoformat()}",
                "meal": s.meal,
                "guests": s.guests,
                "event": s.event,
            }
            for s in week.slots
            if s.covered and not s.fixed
        ],
        "needs": week.needs,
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
    }
    ctx = CheckContext(
        excluded_terms=cfg.excluded_terms(),
        equipment=cfg.equipment,
        used_labels=already,
        used_recipe_ids=[p.recipe_id for p in kept if p.recipe_id is not None],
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
        web_search=cfg.web_search,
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


def execute_run(sessions: Callable[[], Any], run_id: int, replace_id: int | None, llm: LLM) -> None:
    """Background job. Reads in one transaction, calls the AI outside any transaction, writes in another one."""
    try:
        with sessions() as db, db.begin():
            run = db.get(EngineRun, run_id)
            week = db.get(Week, run.week_id)
            cfg = get_config(db)
            inp = build_input(db, week, cfg, get_secrets(db), replace_id, run.instruction)
        result = run_engine(inp, llm)
        with sessions() as db, db.begin():
            run = db.get(EngineRun, run_id)
            week = db.get(Week, run.week_id)
            store_menu(db, week, result.menu, result.remarks, replace_id)
            run.status = "done"
            run.iterations = result.iterations
            run.remarks = result.remarks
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
