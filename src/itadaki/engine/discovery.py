"""Discovery engine: adds complete recipes never tasted, the discoveries, in the background (domain/discovery.py).

keywords (AI) → titles (AI and ideas) → filter (code, then AI) → pages read and ranked (code) → recipe written from one
page (AI) → checks (code, then AI) → photo → stock. A page that fails gives way to the next one; a title without any
good page is kept as « discarded », so it is not searched again. One transaction per step, the AI and the web outside
of them.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from itadaki import photos, webpage
from itadaki.domain import discovery as rules
from itadaki.domain import equipment, foods, rating, reminder, timing
from itadaki.domain.checker import CheckContext, Dish, check, forbidden
from itadaki.domain.config import AppConfig, Secrets
from itadaki.domain.shopping import normalize_name
from itadaki.domain.week import PARIS
from itadaki.engine import websearch
from itadaki.engine.llm import LLM
from itadaki.engine.prompts import prompt
from itadaki.engine.schemas import (
    CombosOut,
    CritiqueOut,
    DiscoveryRecipeOut,
    DuplicatesOut,
    PagesOut,
    RecipeReviewOut,
    StepsOut,
    TitleOut,
    TitlesOut,
    WordOut,
)
from itadaki.engine.service import make_image_search, make_search, uses_claude_web_search
from itadaki.models import Discovery, DiscoveryRun, Idea, Recipe, Setting
from itadaki.services import (
    get_config,
    new_recipe_from_ai,
    recipe_minutes,
    recipe_protein,
    recipe_starch,
    side_missing,
)

log = logging.getLogger("itadaki.discovery")

STATE_KEY = "discovery_state"
RETRY = timedelta(hours=1)  # R-DISC-04: after a failed automatic run
ROUNDS = 3  # batches of titles asked at most in a run
TRIES = 3  # titles tried at most, per recipe wanted
STEPS_PAGES, STEPS_TEXT = 3, 6000  # R-STEPS-01: pages read, characters kept of one without structured data
MAX_PHOTOS = 12  # pictures tried, as many as the manual search shows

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


def start_run(
    sessions: Sessions,
    requested: int,
    trigger: str,
    keywords: list[str] | None = None,
    excluded: list[str] | None = None,
) -> int:
    """One run at a time, recorded in its own transaction before the background job starts."""
    with sessions() as db, db.begin():
        if db.scalar(select(DiscoveryRun).where(DiscoveryRun.status == "running")) is not None:
            raise HTTPException(409, "a discovery run is already going on")
        run = DiscoveryRun(requested=requested, trigger=trigger, keywords=keywords or [], excluded=excluded or [])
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
    """No page gives a complete recipe for this title; missing = the appliances it lacked (R-EQUIP-05)."""

    def __init__(self, reason: str, missing: list[str] | None = None) -> None:
        super().__init__(reason)
        self.missing = missing or []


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
            run = db.get(DiscoveryRun, run_id)
            self.requested: int = run.requested
            self.asked: list[str] = list(run.keywords)  # R-DISC-08
            self.banned = equipment.unique([*self.cfg.discovery_excluded, *run.excluded])  # R-DISC-09
        self.added = self.tried = 0
        self.combo = 0  # number of the combination of the current dish, 0 = none
        self.month = (now.astimezone(PARIS) + timedelta(days=14)).month  # a discovery is cooked in the coming weeks

    def step(self, name: str, current: str = "") -> None:
        with self.sessions() as db, db.begin():
            run = db.get(DiscoveryRun, self.run_id)
            if run.cancel_requested:
                raise Cancelled
            run.step, run.current = name, current[:200]
            run.current_words = run.combos[self.combo - 1]["words"] if current and self.combo else []
        log.info("discovery_step", extra={"run_id": self.run_id, "step": name, "dish": current})

    # -------------------------------------------------------- keywords, then titles

    def combos(self, needs: dict[str, Any]) -> list[dict[str, Any]]:
        """R-DISC-10: the keywords of the next titles, kept in the run with their results. [{id, words}], the id is the
        place in run.combos plus 1."""
        self.step("keywords")
        with self.sessions() as db, db.begin():
            runs = db.scalars(select(DiscoveryRun).order_by(DiscoveryRun.id.desc()).limit(rules.COMBO_MEMORY)).all()
            past = [c for r in runs for c in r.combos][: rules.COMBO_MEMORY]
        count = min(max(self.requested - self.added, 3), 12)
        asked = self.llm.structured(
            task="discovery_keywords",
            system=prompt(self.cfg.prompts, "discovery_keywords"),
            payload={
                "count": count + 2,  # some will be refused
                "focus": self.asked,
                "favourites": self.cfg.discovery_keywords,
                "excluded": [*self.cfg.excluded_terms(), *self.banned],
                "needs": needs,
                "equipment": self.cfg.equipment,
                "tried": [{"words": c["words"], "found": c["found"]} for c in past],
            },
            schema=CombosOut,
        )
        new = rules.new_combos(
            [c.words for c in asked.combos], self.asked, self.banned, [c["words"] for c in past], count
        )
        with self.sessions() as db, db.begin():
            run = db.get(DiscoveryRun, self.run_id)
            first = len(run.combos) + 1
            run.combos = [*run.combos, *({"words": w, "tried": 0, "found": 0} for w in new)]
        log.info("discovery_keywords", extra={"run_id": self.run_id, "combos": new})
        return [{"id": first + n, "words": words} for n, words in enumerate(new)]

    def titles(self, with_ideas: bool) -> list[tuple[TitleOut, int | None]]:
        """R-DISC-02/05: new titles (with the idea they come from), none of a dish already known."""
        missing = self.requested - self.added
        with self.sessions() as db, db.begin():
            known_names = known_dishes(db, self.cfg.equipment)
            lacked = [e["name"] for e in missing_equipment(db, self.cfg.equipment)]
            known = rules.Known(known_names)
            stock = [
                rules.Stocked(r.country, recipe_starch(r), recipe_protein(r), recipe_minutes(r))
                for r in db.scalars(select(Recipe).where(Recipe.status == rating.DISCOVERY))
            ]
            waiting = db.scalars(select(Idea).where(Idea.recipe_id.is_(None)).order_by(Idea.id)).all()
            ideas = [(i.id, i.name) for i in waiting if not known.has(i.name)] if with_ideas else []
            ideas = [x for x in ideas if not rules.excluded_by(self.banned, [x[1]])]
        out: list[tuple[TitleOut, int | None]] = []
        from_ideas = min(round(missing * self.cfg.discovery_ideas_share / 100), len(ideas))
        for idea_id, name in ideas[:from_ideas]:
            out.append((TitleOut(name=name), idea_id))
            known.add(name)
        wanted = missing - from_ideas
        if wanted <= 0:
            return out
        needs = rules.needs(stock, self.cfg.discovery_countries, self.month)
        combos = self.combos(needs)
        self.step("titles")
        names = sorted({" / ".join(x for x in pair if x) for pair in known_names})
        asked = self.llm.structured(
            task="discovery_titles",
            system=prompt(self.cfg.prompts, "discovery_titles"),
            payload={
                "count": wanted * 2,  # some will be refused
                "combos": combos,
                "needs": needs,
                "known": names,
                "excluded": [*self.cfg.excluded_terms(), *self.banned],
                "appliance_names": [*self.cfg.equipment, *lacked],  # spelling only
                "diet": self.cfg.diet,
            },
            schema=TitlesOut,
        )
        fresh = []
        ids = {c["id"] for c in combos}
        for title in asked.titles:
            title.combo = title.combo if title.combo in ids else 0
            if rules.excluded_by(self.banned, [title.name, title.original_name], title.country.strip().upper()):
                continue  # R-DISC-09
            if title.name.strip() and not known.has(title.name, title.original_name):
                known.add(title.name, title.original_name)
                title.original_name = rules.latin_title(title.original_name)  # R-DISC-06
                fresh.append(title)
        if fresh:
            same = self.llm.structured(
                task="discovery_filter",
                system=prompt(self.cfg.prompts, "discovery_filter"),
                payload={"titles": [dish_of(t) for t in fresh], "known": names, "excluded": self.banned},
                schema=DuplicatesOut,
            )
            dropped = {*same.duplicates, *(same.excluded if self.banned else [])}
            fresh = [t for t in fresh if t.name not in dropped]
        possible = []
        for title in fresh:
            if absent := equipment.missing(title.equipment, self.cfg.equipment):  # R-EQUIP-05: refused before reading
                self.save(title, None, None, self.lacks(title, absent), absent)
            else:
                possible.append(title)
        return out + [(t, None) for t in possible]

    def lacks(self, title: TitleOut, absent: list[str]) -> str:
        ctx = CheckContext([], self.cfg.equipment)
        return " ; ".join(forbidden(Dish(title.name, [], absent), ctx, self.cfg.language))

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
            payload={"dish": dish_of(title), "page": source, "appliance_names": self.cfg.equipment},
            schema=DiscoveryRecipeOut,
        )
        out.name = " ".join(out.name.split())[:200] or title.name  # R-DISC-14: what this page cooks
        out.original_name = title.original_name or rules.latin_title(out.original_name)
        out.country = (title.country or out.country).strip().upper()[:2]
        self.step("check", title.name)
        items = [(i.name, i.quantity, i.unit) for i in out.ingredients]
        minutes = timing.total_minutes(out.prep_minutes, out.cook_minutes)
        wrong = rules.problems(items, out.steps, out.base_servings, minutes)
        if side_missing(items, foods.starch_of(items)):  # R-DISH-01
            wrong.append("sans accompagnement : ni féculent ni légume")
        ctx = CheckContext(self.cfg.excluded_terms(), self.cfg.equipment, expected_count=1)
        names = [f"{i.name} {i.detail}" for i in out.ingredients]
        # R-EQUIP-04: what every kitchen has is not written down, unless it is in the list.
        owned = {normalize_name(e) for e in self.cfg.equipment}
        out.equipment = [
            e
            for e in equipment.spell(out.equipment, self.cfg.equipment)
            if equipment.blocking(e) or normalize_name(e) in owned
        ]
        wrong += rules.misnamed(out.name, names, out.equipment, self.cfg.equipment, minutes)  # R-DISC-14
        with self.sessions() as db:
            if rules.Known(known_dishes(db, self.cfg.equipment)).has(out.name):
                wrong.append(f"déjà connu : {out.name}")  # R-DISC-02
        term = rules.excluded_by(self.banned, [out.name, out.original_name, *names, *out.tags], out.country)
        if term:
            wrong.append(f"contient « {term} », à ne pas proposer")
        wrong += check([Dish(out.name, names, out.equipment)], ctx, self.cfg.language)
        if wrong:
            raise NoPage(" ; ".join(wrong), equipment.missing(out.equipment, self.cfg.equipment))
        review = self.llm.structured(
            task="discovery_review",
            system=prompt(self.cfg.prompts, "discovery_review"),
            payload={"dish": dish_of(title), "page": source, "recipe": out.model_dump()},
            schema=CritiqueOut,
        )
        if not review.ok:
            raise NoPage(" ; ".join(review.remarks) or "fiche refusée au contrôle")
        return out

    def photo(self, name: str, page: webpage.Page) -> str:
        """R-DISC-01: a picture of the dish found like the manual search does (R-PHOTO-03: same providers, same words),
        else the one the page gives for the recipe. Never the header picture of a site: it often shows something else.
        File name in the photos folder."""
        self.step("photo", name)
        word = "recipe" if self.cfg.language == "en" else "recette"
        try:
            urls = self.web.images(f"{name} {word}")[:MAX_PHOTOS]
        except Exception as exc:
            log.warning("discovery_image_search_failed", extra={"error": str(exc)})
            urls = []
        if own := webpage.recipe_image(page.recipe):
            urls.append(urljoin(page.url, own))
        for url in urls:
            try:
                data, media = self.web.picture(url)
                if media in photos.EXTENSIONS:
                    return photos.save(self.data_dir, 0, data, photos.MAX_DOWNLOAD)  # R-PHOTO-04
            except Exception as exc:  # this picture cannot be read: the next one
                log.info("discovery_photo_failed", extra={"url": url, "error": str(exc)})
        raise NoPage("photo introuvable")

    def dish(self, title: TitleOut) -> _Found:
        reason, absent = "aucune page de recette trouvée", []
        for page, score, count in self.pages(title):
            try:
                recipe = self.write(title, page)
                return _Found(recipe, page.url, self.photo(recipe.name, page), score, count)
            except NoPage as exc:
                reason = str(exc)
                absent += exc.missing
        raise NoPage(reason, equipment.unique(absent))

    def save(
        self,
        title: TitleOut,
        idea_id: int | None,
        found: _Found | None,
        reason: str,
        absent: list[str] | None = None,
    ) -> None:
        with self.sessions() as db, db.begin():
            d = Discovery(
                name=title.name[:200],
                original_name=title.original_name[:200],
                country=title.country[:2],
                idea_id=idea_id,
                reason=reason,
                status="discarded",
                missing_equipment=absent or [],
                created_at=self.now,
            )
            if found is not None:
                d.status, d.recipe_id = "used", self.add_recipe(db, found, d).id
            db.add(d)
            run = db.get(DiscoveryRun, self.run_id)
            run.added, run.tried = self.added, self.tried
            entry = {"title": title.name, "result": "ready" if found else "discarded", "reason": reason}
            if found is not None:
                entry["name"] = found.recipe.name  # R-DISC-14: may differ from the title searched
            run.log = [*run.log, entry]
            run.combos = [  # R-DISC-10: what each combination gave
                {**c, "tried": c["tried"] + 1, "found": c["found"] + (found is not None)} if n == title.combo else c
                for n, c in enumerate(run.combos, 1)
            ]

    def add_recipe(self, db: Session, found: _Found, d: Discovery) -> Recipe:
        """R-DISC-01: a discovery is a recipe nobody rated yet. The idea it comes from is marked as done."""
        r = new_recipe_from_ai(db, found.recipe, found.recipe.tips)
        r.origin, r.source_url, r.photo = "discovery", found.url[:500], found.photo
        r.original_name, r.country = found.recipe.original_name[:200], r.country or d.country
        r.source_rating, r.source_reviews, r.created_at = found.rating, found.reviews, self.now
        idea = db.get(Idea, d.idea_id) if d.idea_id else None
        if idea is not None and idea.recipe_id is None:
            idea.recipe_id = r.id
        db.flush()
        return r

    def go(self) -> None:
        for turn in range(ROUNDS):
            titles = self.titles(with_ideas=turn == 0 and not self.asked)  # R-DISC-08
            for title, idea_id in titles:
                if self.added >= self.requested or self.tried >= self.requested * TRIES:
                    return
                self.tried += 1
                self.combo = title.combo
                try:
                    found = self.dish(title)
                except NoPage as exc:
                    self.save(title, idea_id, None, str(exc), exc.missing)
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
        run.status, run.error, run.step, run.current, run.current_words = status, error, "", "", []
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
    """R-DISC-04: the stock is every discovery, however it entered the recipes."""
    return db.scalar(select(func.count()).select_from(Recipe).where(Recipe.status == rating.DISCOVERY)) or 0


def where_now(db: Session, log: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """R-DISC-07: the details of a run, with where each dish is now: still a discovery (ready), rated (used), failed,
    rejected or deleted (rejected), without any good page (discarded)."""
    titles = [e["title"] for e in log]
    found = db.execute(
        select(Discovery.name, Discovery.status, Recipe.status)
        .outerjoin(Recipe, Recipe.id == Discovery.recipe_id)
        .where(Discovery.name.in_(titles))
        .order_by(Discovery.id)
    )
    now = {}
    for name, status, recipe in found:
        if status == "used":
            status = {rating.DISCOVERY: "ready", None: "rejected", "failed": "rejected"}.get(recipe, "used")
        now[name] = status
    return [{**e, "result": now.get(e["title"], e["result"])} for e in log]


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


def _pages_about(cfg: AppConfig, web: Web | None, name: str) -> list[dict[str, Any]]:
    """A few recipes of the internet close to this dish. Without an internet search, or when it fails: none, the AI does
    without."""

    def read(url: str) -> webpage.Page | None:
        try:
            return web.page(url) if web else None
        except Exception as exc:
            log.info("steps_page_failed", extra={"url": url, "error": str(exc)})
            return None

    urls: list[str] = []
    if web is not None:
        word = "recipe" if cfg.language == "en" else "recette"
        try:
            urls = [r.url for r in web.search(f"{word} {name}")][:STEPS_PAGES]
        except Exception as exc:
            log.warning("steps_search_failed", extra={"error": str(exc)})
    with ThreadPoolExecutor(max_workers=STEPS_PAGES) as pool:
        pages = [p for p in pool.map(read, urls) if p is not None]
    return [
        {"title": p.title, "recipe": p.recipe} if p.recipe else {"title": p.title, "text": p.text[:STEPS_TEXT]}
        for p in pages
        if p.recipe or len(p.text) >= 200
    ]


def write_steps(cfg: AppConfig, llm: LLM, web: Web | None, recipe: dict[str, Any]) -> list[str]:
    """R-STEPS-01: the steps of a recipe being written, from what the AI knows of the dish and a few pages about it."""
    out = llm.structured(
        task="recipe_steps",
        system=prompt(cfg.prompts, "recipe_steps"),
        payload={"recipe": recipe, "pages": _pages_about(cfg, web, recipe["name"]), "equipment": cfg.equipment},
        schema=StepsOut,
    )
    return rules.tidy_steps(out.steps)


def review_recipe(cfg: AppConfig, llm: LLM, web: Web | None, recipe: dict[str, Any]) -> RecipeReviewOut:
    """R-REVIEW-01: a recipe read again by the AI, corrected when something is wrong."""
    out = llm.structured(
        task="recipe_review",
        system=prompt(cfg.prompts, "recipe_review"),
        payload={"recipe": recipe, "pages": _pages_about(cfg, web, recipe["name"]), "equipment": cfg.equipment},
        schema=RecipeReviewOut,
    )
    out.steps = rules.tidy_steps(out.steps)
    out.remarks = [x for x in (" ".join(r.split()) for r in out.remarks) if x]
    return out


def correct_word(cfg: AppConfig, llm: LLM, word: str) -> str:
    """R-DISC-11."""
    out = llm.structured(
        task="keyword_spelling",
        system=prompt(cfg.prompts, "keyword_spelling"),
        payload={"word": word},
        schema=WordOut,
    )
    return rules.corrected(word, out.word)


def dish_of(title: TitleOut) -> dict[str, Any]:
    """What the AI needs to know of a title."""
    return title.model_dump(include={"name", "original_name", "country"})


def known_dishes(db: Session, owned: list[str]) -> list[tuple[str, str]]:
    """R-DISC-02: (French name, original name) of the recipes and of every title searched. R-EQUIP-05: a
    dish left out for an appliance bought since may come back."""
    rows = [(r.name, r.original_name) for r in db.scalars(select(Recipe))]
    return rows + [
        (d.name, d.original_name)
        for d in db.scalars(select(Discovery))
        if not d.missing_equipment or equipment.missing(d.missing_equipment, owned)
    ]


def missing_equipment(db: Session, owned: list[str]) -> list[dict[str, Any]]:
    """R-EQUIP-05: the appliances absent from the kitchen, with the dishes left out because of them."""
    rows = db.scalars(select(Discovery).where(Discovery.status == "discarded").order_by(Discovery.id.desc()))
    return equipment.count_missing([(d.name, d.missing_equipment) for d in rows], owned)
