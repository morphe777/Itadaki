"""ASGI application: API on /api, MCP on /mcp, built front-end on /."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import sys
import threading
from collections.abc import AsyncIterator, Callable
from datetime import UTC, datetime, timedelta
from functools import partial
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.routing import Route

from itadaki import __version__, photos, push, shops
from itadaki.api.routes import router
from itadaki.config import Settings
from itadaki.db import Database, migrate
from itadaki.domain.config import AppConfig, Secrets
from itadaki.engine import discovery, products
from itadaki.engine import service as engine
from itadaki.engine.fake import FakeFood, FakeWeb, fake_shop
from itadaki.engine.llm import LLM
from itadaki.http_guard import HttpGuard
from itadaki.mcp_server import build_mcp, mcp_asgi
from itadaki.openfoodfacts import OpenFoodFacts
from itadaki.products import InvoiceRefused
from itadaki.security import Attempts, SetupCode, has_password
from itadaki.services import get_config, get_secrets, lighten_photos, unrated_labels_of_day

log = logging.getLogger("itadaki")
_STD_ATTRS = set(logging.LogRecord("", 0, "", 0, "", None, None).__dict__) | {"message", "asctime"}


class JsonFormatter(logging.Formatter):
    """One JSON line per log record, on stdout (12-factor)."""

    def format(self, record: logging.LogRecord) -> str:
        out: dict[str, Any] = {
            "ts": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="seconds"),
            "level": record.levelname.lower(),
            "logger": record.name,
            "msg": record.getMessage(),
        }
        out |= {k: v for k, v in record.__dict__.items() if k not in _STD_ATTRS}
        if record.exc_info:
            out["exc"] = self.formatException(record.exc_info)
        return json.dumps(out, ensure_ascii=False, default=str)


def setup_logging() -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(logging.INFO)


def check_data_dir(data_dir: Path) -> None:
    """Stop at once, with a clear message, if /data cannot be written (expected owner: UID:GID 1000:1000)."""
    try:
        data_dir.mkdir(parents=True, exist_ok=True)
        probe = data_dir / ".write-test"
        probe.write_text("ok")
        probe.unlink()
    except OSError as exc:
        try:
            st = data_dir.stat()
            owner = f"{st.st_uid}:{st.st_gid}"
        except OSError:
            owner = "unknown"
        log.critical(
            "data_dir_not_writable",
            extra={
                "path": str(data_dir),
                "uid": os.getuid(),
                "expected": "1000:1000",
                "owner": owner,
                "error": str(exc),
            },
        )
        raise SystemExit(
            f"{data_dir} is not writable by UID {os.getuid()} (owner {owner}, expected 1000:1000)"
        ) from exc


# R-PUSH-01: service worker and manifest of the app added to the Home Screen.
PWA_FILES = {"sw.js": "text/javascript", "manifest.webmanifest": "application/manifest+json"}


def create_app(
    settings: Settings,
    *,
    clock: Callable[[], datetime] | None = None,
    llm_factory: Callable[[AppConfig, Secrets], LLM] | None = None,
    web_factory: Callable[[AppConfig, Secrets, LLM], Any] | None = None,
    food: OpenFoodFacts | None = None,
    read_shop: Callable[[str], shops.Found | None] | None = None,
    picture: Callable[[str], tuple[bytes, str]] | None = None,
) -> FastAPI:
    check_data_dir(settings.data_dir)
    db = Database(settings.db_path)
    migrate(db.engine)
    with db.sessions.begin() as s:
        engine.interrupt_stale_runs(s)
        discovery.interrupt_stale_runs(s)
        products.interrupt_stale_runs(s)
        push.ensure_keys(s)  # R-PUSH-01: VAPID keys, created once
        needs_setup = not has_password(s)
    lighten_photos(db.sessions, settings.data_dir)

    setup_code = SetupCode()
    if needs_setup:
        setup_code.issue()

    api = FastAPI(title="Itadaki", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)
    api.include_router(router)

    @api.exception_handler(InvoiceRefused)
    async def refused(_request: Request, exc: InvoiceRefused) -> JSONResponse:
        return JSONResponse({"detail": exc.detail, "about": exc.about}, exc.status_code)

    api.add_middleware(HttpGuard, web_dir=settings.web_dir)
    api.state.settings = settings
    api.state.db = db
    api.state.setup_code = setup_code
    api.state.attempts = Attempts()
    api.state.clock = clock or (lambda: datetime.now(UTC))
    factory = llm_factory or partial(engine.make_llm, settings)
    api.state.llm_factory = factory

    def run_engine_job(run_id: int, llm: LLM, only: int | None, replace_id: int | None) -> None:
        """Run the engine in a background thread (the AI calls can take minutes)."""
        job = partial(engine.execute_run, db.sessions, run_id, llm, only, replace_id)
        threading.Thread(target=job, name=f"engine-run-{run_id}", daemon=True).start()

    api.state.run_engine = run_engine_job

    def run_review_job(run_id: int, llm: LLM) -> None:
        job = partial(engine.execute_review, db.sessions, run_id, llm)
        threading.Thread(target=job, name=f"engine-review-{run_id}", daemon=True).start()

    api.state.run_review = run_review_job
    if web_factory is None:
        web_factory = (lambda cfg, secrets, llm: FakeWeb()) if settings.fake_llm else discovery.make_web
    api.state.web_factory = web_factory

    def run_discovery_job(run_id: int, llm: LLM, web: Any) -> None:
        now = api.state.clock()
        job = partial(discovery.execute_run, db.sessions, settings.data_dir, run_id, llm, web, now)
        threading.Thread(target=job, name=f"discovery-run-{run_id}", daemon=True).start()

    api.state.run_discovery = run_discovery_job
    api.state.read_shop = read_shop or (fake_shop if settings.fake_llm else shops.fetch)
    api.state.picture = picture or (FakeWeb().picture if settings.fake_llm else photos.download)
    api.state.food = food or (FakeFood() if settings.fake_llm else OpenFoodFacts())

    def run_products_job(
        run_id: int, llm: LLM, week_id: int | None = None, product_id: int | None = None, web: Any = None
    ) -> None:
        job = partial(products.execute_run, db.sessions, run_id, llm, api.state.food, api.state.clock())
        options = {"week_id": week_id, "product_id": product_id, "web": web}
        threading.Thread(target=job, kwargs=options, name=f"product-run-{run_id}", daemon=True).start()

    api.state.run_products = run_products_job

    mcp = build_mcp(api)

    def reminder_tick() -> None:
        """R-PUSH-01: the morning rating reminder, when due (checked every minute)."""
        now = api.state.clock()
        with db.sessions.begin() as s:
            cfg = get_config(s)
            labels = unrated_labels_of_day(s, push.yesterday(now))
            push.run_reminder(s, now, cfg.rating_reminder, cfg.language, labels)

    def discovery_tick() -> None:
        """R-DISC-04: the automatic discovery run, when due (checked every minute). Without an AI or a way to search,
        there is nothing to try: the Discoveries tab says what is missing."""
        with db.sessions.begin() as s:
            cfg, secrets = get_config(s), get_secrets(s)
            if not (settings.fake_llm or cfg.ai_ready(secrets)):
                return
            llm = api.state.llm_factory(cfg, secrets)
            web = api.state.web_factory(cfg, secrets, llm)
            count = discovery.prepare_auto(s, api.state.clock()) if web is not None else 0
        if count:
            api.state.run_discovery(discovery.start_run(db.sessions, count, "auto"), llm, web)

    api.state.discovery_tick = discovery_tick
    food_waits: list[datetime] = []  # until when, once Open Food Facts asked to wait

    def food_tick() -> None:
        """R-FOOD-01: scores read little by little; ten minutes of rest when Open Food Facts asks for it."""
        now = api.state.clock()
        if food_waits and now < food_waits[-1]:
            return
        if not products.read_facts(db.sessions, api.state.food, now):
            food_waits[:] = [now + timedelta(minutes=10)]

    api.state.food_tick = food_tick

    def review_tick() -> None:
        """R-CLEAN-02: some cards of products reviewed each night."""
        now = api.state.clock()
        with db.sessions.begin() as s:
            if not products.review_due(s, now):
                return
            cfg, secrets = get_config(s), get_secrets(s)
            if not (settings.fake_llm or cfg.ai_ready(secrets)):
                return
            llm = api.state.llm_factory(cfg, secrets)
            web = api.state.web_factory(cfg, secrets, llm)
        api.state.run_products(products.start_run(db.sessions, "review", auto=True), llm, web=web)

    api.state.review_tick = review_tick

    async def scheduler() -> None:
        while True:
            for tick in (reminder_tick, discovery_tick, food_tick, review_tick):
                try:
                    await asyncio.to_thread(tick)
                except Exception:  # a failed tick is logged and tried again at the next minute
                    log.exception("scheduled_tick_failed", extra={"task": tick.__name__})
            await asyncio.sleep(60)

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        async with mcp.session_manager.run():
            log.info("itadaki_started", extra={"version": __version__, "commit": settings.commit})
            task = asyncio.create_task(scheduler()) if settings.scheduler else None
            yield
            if task is not None:
                task.cancel()

    api.router.lifespan_context = lifespan
    api.router.routes.append(Route("/mcp", endpoint=mcp_asgi(mcp), methods=["GET", "POST", "DELETE"]))

    web_dir = settings.web_dir
    if web_dir and (web_dir / "index.html").is_file():
        api.mount("/assets", StaticFiles(directory=web_dir / "assets"), name="assets")

        @api.get("/{path:path}", include_in_schema=False)
        async def spa(path: str) -> FileResponse:
            """Built front-end: real files as they are, any other path gets index.html (client routing)."""
            if path.startswith(("api/", "mcp")):
                return FileResponse(web_dir / "index.html", status_code=404)
            target = (web_dir / path).resolve()
            if path and target.is_file() and web_dir.resolve() in target.parents:
                if path in PWA_FILES:  # R-PUSH-01: checked again at each visit, like the page
                    return FileResponse(target, media_type=PWA_FILES[path], headers={"Cache-Control": "no-cache"})
                return FileResponse(target)
            # The page names the current hashed assets: the browser must ask again each time, or it keeps running
            # the interface of a previous version after an update.
            return FileResponse(web_dir / "index.html", headers={"Cache-Control": "no-cache"})

    return api
