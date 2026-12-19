"""Discovery engine: fills a stock of complete recipes in the background (rules: domain/discovery.py).

titles (AI and ideas) → filter (code, then AI) → pages read and ranked (code) → recipe written from one page (AI) →
checks (code, then AI) → photo → stock. A page that fails gives way to the next one; a title without any good page is
kept as « discarded », so it is not searched again. One transaction per step, the AI and the web outside of them.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from itadaki import photos, webpage
from itadaki.domain import discovery as rules
from itadaki.domain import foods, reminder, timing
from itadaki.domain.checker import CheckContext, Dish, check
from itadaki.domain.config import AppConfig, Secrets
from itadaki.domain.week import PARIS
from itadaki.engine import websearch
from itadaki.engine.llm import LLM
from itadaki.engine.prompts import prompt
from itadaki.engine.schemas import CritiqueOut, DiscoveryRecipeOut, DuplicatesOut, PagesOut, TitleOut, TitlesOut
from itadaki.engine.service import make_image_search, make_search, uses_claude_web_search
from itadaki.models import Discovery, DiscoveryRun, Idea, Recipe, Setting
from itadaki.services import get_config

log = logging.getLogger("itadaki.discovery")

STATE_KEY = "discovery_state"
RETRY = timedelta(hours=1)  # R-DISC-04: after a failed automatic run
ROUNDS = 3  # batches of titles asked at most in a run
TRIES = 3  # titles tried at most, per recipe wanted
MAX_PHOTOS = 4  # pictures tried when the page has none

Sessions = Callable[[], Any]


@dataclass
class Web:
    """The internet, as the engine uses it."""

    search: Callable[[str], list[websearch.WebResult]]
    page: Callable[[str], webpage.Page]
    images: Callable[[str], list[str]]
    picture: Callable[[str], tuple[bytes, str]]


def make_web(cfg: AppConfig, secrets: Secrets, llm: LLM) -> Web | None:
    """The search providers of Administration, else Claude's own web search; None when there is neither."""
    search = make_search(cfg, secrets)
    if search is None:
        if not uses_claude_web_search(cfg):
            return None

        def search(query: str) -> list[websearch.WebResult]:
            out = llm.structured(
                task="discovery_pages",
                system=prompt(cfg.prompts, "discovery_pages"),
                payload={"query": query, "count": cfg.discovery_pages},
                schema=PagesOut,
                web_search=True,
            )
            return [websearch.WebResult(p.title, p.url, "") for p in out.pages]

    find = make_image_search(cfg, secrets)
    return Web(
        search=search,
        page=lambda url: webpage.read(*reversed(webpage.download(url))),
        images=lambda q: [x.url for x in find(q)] if find is not None else [],
        picture=photos.download,
    )


# ---------------------------------------------------------------- runs


def start_run(sessions: Sessions, requested: int, trigger: str) -> int:
    """One run at a time, recorded in its own transaction before the background job starts."""
    with sessions() as db, db.begin():
        if db.scalar(select(DiscoveryRun).where(DiscoveryRun.status == "running")) is not None:
            raise HTTPException(409, "a discovery run is already going on")
        run = DiscoveryRun(requested=requested, trigger=trigger)
        db.add(run)
        db.flush()
        run_id: int = run.id
    return run_id


def cancel_run(sessions: Sessions) -> bool:
    with sessions() as db, db.begin():
        run = db.scalar(select(DiscoveryRun).where(DiscoveryRun.status == "running"))
        if run is None:
            return False
        run.cancel_requested = True
        return True


def interrupt_stale_runs(db: Session) -> None:
    for run in db.scalars(select(DiscoveryRun).where(DiscoveryRun.status == "running")):
        run.status, run.error, run.finished_at = "failed", "interrupted by a restart", datetime.now(UTC)


class Cancelled(Exception):
    """The user stopped the run; raised at its next step."""


class NoPage(Exception):
    """No page gives a complete recipe for this title."""


@dataclass
class _Found:
    recipe: DiscoveryRecipeOut
    url: str
    photo: str
    rating: float | None
    reviews: int


class _Run:
    def __init__(self, sessions: Sessions, data_dir: Path, run_id: int, llm: LLM, web: Web, now: datetime) -> None:
        self.sessions, self.data_dir, self.run_id = sessions, data_dir, run_id
        self.llm, self.web, self.now = llm, web, now
        with sessions() as db, db.begin():
            self.cfg = get_config(db)
            self.requested: int = db.get(DiscoveryRun, run_id).requested
        self.added = self.tried = 0
        self.month = (now.astimezone(PARIS) + timedelta(days=14)).month  # a discovery is cooked in the coming weeks

    def step(self, name: str, current: str = "") -> None:
        with self.sessions() as db, db.begin():
            run = db.get(DiscoveryRun, self.run_id)
            if run.cancel_requested:
                raise Cancelled
            run.step, run.current = name, current[:200]
        log.info("discovery_step", extra={"run_id": self.run_id, "step": name, "dish": current})

    # -------------------------------------------------------- titles

    def titles(self, with_ideas: bool) -> list[tuple[TitleOut, int | None]]:
        """R-DISC-02/05: new titles (with the idea they come from), none of a dish already known."""
        self.step("titles")
        missing = self.requested - self.added
        with self.sessions() as db, db.begin():
            known_names = known_dishes(db)
            known = rules.Known(known_names)
            stock = [
                rules.Stocked(d.country, *main_foods(d.recipe or {}), minutes_of(d.recipe or {}))
                for d in db.scalars(select(Discovery).where(Discovery.status == "ready"))
            ]
            waiting = db.scalars(select(Idea).where(Idea.recipe_id.is_(None)).order_by(Idea.id)).all()
            ideas = [(i.id, i.name) for i in waiting if not known.has(i.name)] if with_ideas else []
        out: list[tuple[TitleOut, int | None]] = []
        from_ideas = min(round(missing * self.cfg.discovery_ideas_share / 100), len(ideas))
        for idea_id, name in ideas[:from_ideas]:
            out.append((TitleOut(name=name), idea_id))
            known.add(name)
        wanted = missing - from_ideas
        if wanted <= 0:
            return out
        names = sorted({" / ".join(x for x in pair if x) for pair in known_names})
        asked = self.llm.structured(
            task="discovery_titles",
            system=prompt(self.cfg.prompts, "discovery_titles"),
            payload={
                "count": wanted * 2,  # some will be refused
                "needs": rules.needs(stock, self.cfg.discovery_countries, self.month),
                "known": names,
                "excluded": self.cfg.excluded_terms(),
                "equipment": self.cfg.equipment,
                "diet": self.cfg.diet,
            },
            schema=TitlesOut,
        )
        fresh = []
        for title in asked.titles:
            if title.name.strip() and not known.has(title.name, title.original_name):
                known.add(title.name, title.original_name)
                fresh.append(title)
        if fresh:
            same = self.llm.structured(
                task="discovery_filter",
                system=prompt(self.cfg.prompts, "discovery_filter"),
                payload={"titles": [t.model_dump() for t in fresh], "known": names},
                schema=DuplicatesOut,
            )
            dropped = set(same.duplicates)
            fresh = [t for t in fresh if t.name not in dropped]
        return out + [(t, None) for t in fresh]

    # -------------------------------------------------------- one dish

    def pages(self, title: TitleOut) -> list[tuple[webpage.Page, float | None, int]]:
        """R-DISC-03: the pages found for a title, best first."""
        self.step("search", title.name)
        urls: list[str] = []
        queries = [f"recette {title.name}"]
        if title.original_name:
            queries.append(f"{title.original_name} recette")
        for query in queries:
            urls += [r.url for r in self.web.search(query) if r.url not in urls]
        ranked = []
        for url in urls[: self.cfg.discovery_pages]:
            try:
                page = self.web.page(url)
            except Exception as exc:  # one page down or refused: the others are read
                log.info("discovery_page_failed", extra={"url": url, "error": str(exc)})
                continue
            if not page.recipe and len(page.text) < 200:
                continue
            score = rules.page_score(page.recipe, self.cfg.discovery_min_rating, self.cfg.discovery_min_reviews)
            if score is not None:
                ranked.append((score, page, *rules.rating_of(page.recipe)))
        ranked.sort(key=lambda x: -x[0])
        return [(page, rating, count) for _, page, rating, count in ranked]

    def write(self, title: TitleOut, page: webpage.Page) -> DiscoveryRecipeOut:
        """The recipe of one page, checked by code then by the AI; NoPage with the reason when refused."""
        self.step("write", title.name)
        content = {"url": page.url, "title": page.title, "recipe": page.recipe} if page.recipe else None
        source = content or {"url": page.url, "title": page.title, "text": page.text}
        out = self.llm.structured(
            task="discovery_write",
            system=prompt(self.cfg.prompts, "discovery_write"),
            payload={"dish": title.model_dump(), "page": source, "equipment": self.cfg.equipment},
            schema=DiscoveryRecipeOut,
        )
        out.name = title.name
        out.original_name = title.original_name or out.original_name
        out.country = (title.country or out.country).strip().upper()[:2]
        self.step("check", title.name)
        items = [(i.name, i.quantity, i.unit) for i in out.ingredients]
        minutes = timing.total_minutes(out.prep_minutes, out.cook_minutes)
        wrong = rules.problems(items, out.steps, out.base_servings, minutes)
        ctx = CheckContext(self.cfg.excluded_terms(), self.cfg.equipment, expected_count=1)
        names = [f"{i.name} {i.detail}" for i in out.ingredients]
        wrong += check([Dish(out.name, names, out.equipment)], ctx, self.cfg.language)
        if wrong:
            raise NoPage(" ; ".join(wrong))
        review = self.llm.structured(
            task="discovery_review",
            system=prompt(self.cfg.prompts, "discovery_review"),
            payload={"dish": title.model_dump(), "page": source, "recipe": out.model_dump()},
            schema=CritiqueOut,
        )
        if not review.ok:
            raise NoPage(" ; ".join(review.remarks) or "fiche refusée au contrôle")
        return out

    def photo(self, title: TitleOut, page: webpage.Page) -> str:
        """R-DISC-01: the picture of the page, else one found for the dish. File name in the photos folder."""
        self.step("photo", title.name)
        urls = [page.image] if page.image else []
        searched = False
        while True:
            for url in urls:
                try:
                    data, media = self.web.picture(url)
                    if media in photos.EXTENSIONS and len(data) <= photos.MAX_UPLOAD:
                        return photos.save(self.data_dir, 0, data)
                except Exception as exc:  # this picture cannot be read: the next one
                    log.info("discovery_photo_failed", extra={"url": url, "error": str(exc)})
            if searched:
                raise NoPage("photo introuvable")
            searched = True
            try:
                urls = self.web.images(f"{title.original_name or title.name} recette")[:MAX_PHOTOS]
            except Exception as exc:
                log.warning("discovery_image_search_failed", extra={"error": str(exc)})
                urls = []

    def dish(self, title: TitleOut) -> _Found:
        reason = "aucune page de recette trouvée"
        for page, rating, count in self.pages(title):
            try:
                recipe = self.write(title, page)
                return _Found(recipe, page.url, self.photo(title, page), rating, count)
            except NoPage as exc:
                reason = str(exc)
        raise NoPage(reason)

    def save(self, title: TitleOut, idea_id: int | None, found: _Found | None, reason: str) -> None:
        with self.sessions() as db, db.begin():
            d = Discovery(
                name=title.name[:200],
                original_name=title.original_name[:200],
                country=title.country[:2],
                idea_id=idea_id,
                reason=reason,
                status="discarded",
                created_at=self.now,
            )
            if found is not None:
                d.status, d.recipe = "ready", found.recipe.model_dump()
                d.original_name, d.country = found.recipe.original_name[:200], found.recipe.country
                d.source_url, d.photo = found.url[:500], found.photo
                d.rating, d.reviews = found.rating, found.reviews
            db.add(d)
            run = db.get(DiscoveryRun, self.run_id)
            run.added, run.tried = self.added, self.tried
            entry = {"title": title.name, "result": d.status, "reason": reason}
            run.log = [*run.log, entry]

    def go(self) -> None:
        for turn in range(ROUNDS):
            titles = self.titles(with_ideas=turn == 0)
            if not titles and turn:
                return
            for title, idea_id in titles:
                if self.added >= self.requested or self.tried >= self.requested * TRIES:
                    return
                self.tried += 1
                try:
                    found = self.dish(title)
                except NoPage as exc:
                    self.save(title, idea_id, None, str(exc))
                    continue
                self.added += 1
                self.save(title, idea_id, found, "")
            if self.added >= self.requested:
                return


def execute_run(sessions: Sessions, data_dir: Path, run_id: int, llm: LLM, web: Web, now: datetime) -> None:
    """Background job. What was added before a failure or a stop stays in the stock."""
    status, error = "done", ""
    try:
        _Run(sessions, data_dir, run_id, llm, web, now).go()
    except Cancelled:
        status = "cancelled"
    except Exception as exc:
        log.exception("discovery_run_failed", extra={"run_id": run_id})
        status, error = "failed", str(exc.detail if isinstance(exc, HTTPException) else exc)[:2000]
    with sessions() as db, db.begin():
        run = db.get(DiscoveryRun, run_id)
        run.status, run.error, run.step, run.current = status, error, "", ""
        run.finished_at = datetime.now(UTC)
        if run.trigger == "auto":  # R-DISC-04: done for the day only when it did not fail
            st = state(db)
            st["last_error"] = error
            if status != "failed":
                st["last_done"] = now.astimezone(PARIS).date().isoformat()
            db.merge(Setting(key=STATE_KEY, value=st))
        log.info("discovery_run_end", extra={"run_id": run_id, "status": status, "added": run.added})


# ---------------------------------------------------------------- automatic run (R-DISC-04)


def state(db: Session) -> dict[str, Any]:
    row = db.get(Setting, STATE_KEY)
    return dict(row.value) if row else {"last_done": None, "last_attempt": None, "last_error": ""}


def ready_count(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(Discovery).where(Discovery.status == "ready")) or 0


def prepare_auto(db: Session, now: datetime) -> int:
    """How many recipes to look for now; 0 = nothing to do at this minute. The first day only notes the date, so
    installing or updating the app never starts a run at once."""
    cfg = get_config(db)
    if not cfg.discovery_enabled:
        return 0
    st, now_paris = state(db), now.astimezone(PARIS)
    if db.get(Setting, STATE_KEY) is None:
        db.merge(Setting(key=STATE_KEY, value={**st, "last_done": now_paris.date().isoformat()}))
        return 0
    last_done = date.fromisoformat(st["last_done"]) if st.get("last_done") else None
    last_attempt = datetime.fromisoformat(st["last_attempt"]).astimezone(PARIS) if st.get("last_attempt") else None
    if not reminder.due(now_paris, cfg.discovery_hour, last_done, last_attempt, RETRY):
        return 0
    if db.scalar(select(DiscoveryRun).where(DiscoveryRun.status == "running")) is not None:
        return 0  # a manual run goes on: looked at again at the next minute
    midnight = datetime.combine(now_paris.date(), time(), PARIS).astimezone(UTC)
    today = select(func.sum(DiscoveryRun.added)).where(
        DiscoveryRun.trigger == "auto", DiscoveryRun.started_at >= midnight
    )
    count = rules.auto_count(cfg.discovery_stock, ready_count(db), cfg.discovery_per_day, int(db.scalar(today) or 0))
    st["last_attempt"] = now.astimezone(UTC).isoformat()
    if count == 0:
        st["last_done"] = now_paris.date().isoformat()  # the stock is full: done for today
    db.merge(Setting(key=STATE_KEY, value=st))
    return count


# ---------------------------------------------------------------- helpers


def known_dishes(db: Session) -> list[tuple[str, str]]:
    """R-DISC-02: (French name, original name) of the recipes and of every discovery, whatever its status."""
    rows = [(r.name, r.original_name) for r in db.scalars(select(Recipe))]
    return rows + [(d.name, d.original_name) for d in db.scalars(select(Discovery))]


def main_foods(recipe: dict[str, Any]) -> tuple[str, str]:
    """R-FOOD-01: main starch and protein of a recipe written by the AI."""
    items = [(str(i["name"]), i.get("quantity"), str(i.get("unit") or "")) for i in recipe.get("ingredients", [])]
    return foods.starch_of(items), foods.protein_of(items)


def minutes_of(recipe: dict[str, Any]) -> int | None:
    return timing.total_minutes(recipe.get("prep_minutes"), recipe.get("cook_minutes"))
