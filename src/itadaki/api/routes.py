"""HTTP API. Everything the front and the MCP server need goes through here (API first)."""

from __future__ import annotations

import io
import logging
import zipfile
from collections.abc import Iterator
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Body, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from pydantic import AfterValidator, BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from itadaki import (
    __version__,
    analysis,
    arrange,
    invoices,
    photos,
    products,
    push,
    remarks,
    search,
    security,
    services,
    shops,
    webpage,
)
from itadaki.api.access import enforce
from itadaki.config import Settings
from itadaki.db import one_moment
from itadaki.domain import discovery as rules
from itadaki.domain import equipment, foods, ingredients, kitchen, units
from itadaki.domain import products as product_rules
from itadaki.domain.config import AiProvider, AppConfig, Word
from itadaki.domain.rating import DISCOVERY
from itadaki.domain.week import meal_of, today_paris, upcoming_week_start, week_going_on
from itadaki.engine import discovery
from itadaki.engine import products as product_runs
from itadaki.engine import service as engine
from itadaki.engine.prompts import DEFAULT_PROMPTS
from itadaki.models import (
    RUN_ONE_MEAL,
    RUN_REVIEW,
    RUN_WEEK,
    ApiToken,
    Component,
    DiscoveryRun,
    EngineRun,
    Idea,
    Plate,
    ProductAudit,
    Recipe,
    RecipeVersion,
    ShoppingItem,
    Week,
)

router = APIRouter(prefix="/api")
log = logging.getLogger("itadaki.api")


def get_db(request: Request) -> Iterator[Session]:
    """One API call = one transaction. Access is checked first, against the single ACCESS list."""
    for db in request.app.state.db.transaction():
        enforce(request, db)
        yield db


def settings_of(request: Request) -> Settings:
    s: Settings = request.app.state.settings
    return s


# scope="function": the transaction is committed BEFORE the response is sent (else the client can read stale data).
DB = Depends(get_db, scope="function")


# ---------------------------------------------------------------- meta & auth


@router.get("/health")
def health(db: Session = DB) -> dict[str, str]:
    return {"status": "ok"}


@router.get("/openapi.json")
def api_description(request: Request, _db: Session = DB) -> dict[str, Any]:
    app: FastAPI = request.app
    return app.openapi()


@router.get("/meta")
def meta(request: Request, db: Session = DB) -> dict[str, Any]:
    """Version and commit only once logged in (before login: the app name alone)."""
    from itadaki.api.access import caller_access

    granted = caller_access(request, db)
    logged = "ui" in granted
    out: dict[str, Any] = {"name": "Itadaki", "language": services.get_config(db).language}
    if granted:  # what a token allows, for a program to say it before it is refused
        out["access"] = "write" if "write" in granted else "read"
    if logged:
        settings = settings_of(request)
        out |= {
            "version": __version__,
            "commit": settings.commit,
            "state": services.footer_state(db, settings.fake_llm),
        }
    return out


@router.get("/extension.zip")
def download_extension(request: Request, _db: Session = DB) -> Response:
    """R-EXT-01: the Chrome extension of this version, in one folder to unzip and load. The base checks the access."""
    web_dir = settings_of(request).web_dir
    folder = web_dir / "extension" if web_dir else None
    if folder is None or not (folder / "manifest.json").is_file():
        raise services.not_found("extension")
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for path in sorted(folder.rglob("*")):
            if path.is_file() and path.name != "files.json":
                z.write(path, Path("itadaki-extension") / path.relative_to(folder))
    headers = {"Content-Disposition": 'attachment; filename="itadaki-extension.zip"', "Cache-Control": "no-store"}
    return Response(out.getvalue(), media_type="application/zip", headers=headers)


@router.get("/auth/state")
def auth_state(request: Request, db: Session = DB) -> dict[str, bool]:
    from itadaki.api.access import caller_access

    return {"has_password": security.has_password(db), "logged_in": "ui" in caller_access(request, db)}


class SetupIn(BaseModel):
    code: str
    password: str = Field(min_length=10, max_length=200)


def _look_at_password(request: Request, db: Session, password: str, wrong: int) -> None:
    """R-AUTH-01: refused with the status `wrong`, or 429 after too many wrong ones."""
    attempts: security.Attempts = request.app.state.attempts
    if wait := attempts.begin(_now(request)):
        raise HTTPException(429, "too many attempts", headers={"Retry-After": str(wait)})
    if not security.check_password(db, password):
        raise HTTPException(wrong, "wrong password")
    attempts.succeeded()


def _set_cookie(response: Response, request: Request, token: str) -> None:
    response.set_cookie(
        security.SESSION_COOKIE,
        token,
        max_age=security.SESSION_DAYS * 86400,
        httponly=True,
        samesite="strict",
        secure=settings_of(request).secure_cookies,
    )


@router.post("/auth/setup")
def auth_setup(body: SetupIn, request: Request, response: Response, db: Session = DB) -> dict[str, bool]:
    if security.has_password(db):
        raise HTTPException(409, "password already set")
    if not request.app.state.setup_code.consume(body.code):
        request.app.state.setup_code.issue()  # a wrong code burns it: a new one is written to the logs
        raise HTTPException(403, "invalid setup code")
    security.set_password(db, body.password)
    _set_cookie(response, request, security.open_session(db, datetime.now(UTC)))
    return {"ok": True}


class LoginIn(BaseModel):
    password: str = Field(max_length=200)


@router.post("/auth/login")
def auth_login(body: LoginIn, request: Request, response: Response, db: Session = DB) -> dict[str, bool]:
    _look_at_password(request, db, body.password, wrong=401)
    _set_cookie(response, request, security.open_session(db, datetime.now(UTC)))
    return {"ok": True}


def _session_token(request: Request) -> str:
    return request.cookies.get(security.SESSION_COOKIE, "")


@router.post("/auth/logout")
def auth_logout(request: Request, response: Response, db: Session = DB) -> dict[str, bool]:
    cookie = request.cookies.get(security.SESSION_COOKIE)
    if cookie:
        security.close_session(db, cookie)
    response.delete_cookie(security.SESSION_COOKIE)
    return {"ok": True}


class PasswordIn(BaseModel):
    current: str = Field(max_length=200)
    password: str = Field(min_length=10, max_length=200)


@router.put("/auth/password")
def change_password(body: PasswordIn, request: Request, db: Session = DB) -> dict[str, int]:
    """R-AUTH-02: a new password closes every other session. 403 and not 401: this browser stays logged in."""
    _look_at_password(request, db, body.current, wrong=403)
    security.set_password(db, body.password)
    return {"closed": security.close_other_sessions(db, _session_token(request), datetime.now(UTC))}


@router.get("/auth/sessions")
def count_sessions(request: Request, db: Session = DB) -> dict[str, int]:
    return {"others": security.other_sessions(db, _session_token(request), datetime.now(UTC))}


@router.delete("/auth/sessions")
def close_sessions(request: Request, db: Session = DB) -> dict[str, int]:
    """R-AUTH-02: a lost or lent device, without a new password."""
    return {"closed": security.close_other_sessions(db, _session_token(request), datetime.now(UTC))}


class TokenIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    scope: Literal["read", "write"] = "read"


@router.get("/tokens")
def list_tokens(db: Session = DB) -> list[dict[str, Any]]:
    rows = db.scalars(select(ApiToken).order_by(ApiToken.id)).all()
    return [{"id": t.id, "name": t.name, "scope": t.scope, "created_at": t.created_at} for t in rows]


@router.post("/tokens")
def create_token(body: TokenIn, db: Session = DB) -> dict[str, Any]:
    row, raw = security.create_token(db, body.name, body.scope)
    return {"id": row.id, "name": row.name, "scope": row.scope, "token": raw}


@router.delete("/tokens/{token_id}")
def delete_token(token_id: int, db: Session = DB) -> dict[str, bool]:
    row = db.get(ApiToken, token_id)
    if row is None:
        raise services.not_found("token")
    db.delete(row)
    return {"ok": True}


# ---------------------------------------------------------------- configuration


@router.get("/config")
def get_config(db: Session = DB) -> AppConfig:
    return services.get_config(db)


@router.put("/config")
def put_config(body: AppConfig, request: Request, db: Session = DB) -> AppConfig:
    cfg = services.save_config(db, body)
    services.follow_typical_week(db, cfg, today_paris(_now(request)))  # R-WEEK-06
    return cfg


@router.get("/secrets")
def get_secrets(db: Session = DB) -> dict[str, dict[str, Any]]:
    """R-SEC-01: for each provider key (« ai:<id> », « search:<id> »), whether it is set and its last 4
    characters. The key itself is never returned."""
    return services.secrets_status(services.get_secrets(db), services.get_config(db))


@router.put("/secrets")
def put_secrets(body: dict[str, str | None], db: Session = DB) -> dict[str, dict[str, Any]]:
    """Body: {key name: value}. null keeps the stored key, "" deletes it."""
    cfg = services.get_config(db)
    return services.secrets_status(services.save_secrets(db, cfg, body), cfg)


class ModelsIn(BaseModel):
    provider: AiProvider
    key: str = ""  # empty: the stored key of this provider


@router.post("/ai/models")
def ai_models(body: ModelsIn, db: Session = DB) -> list[dict[str, str]]:
    """R-AI-02: models offered by a provider, read live from its API. Saves nothing: the provider may be new."""
    p, name = body.provider, body.provider.secret_name()
    same = services.get_config(db).key_targets().get(name) == (p.kind, p.url())  # R-SEC-01: the key goes nowhere else
    stored = services.get_secrets(db).get(name) if same else ""
    return engine.list_models(p, body.key.strip() or stored)


@router.get("/prompts/defaults")
def prompt_defaults(db: Session = DB) -> dict[str, str]:
    return DEFAULT_PROMPTS


@router.get("/search")
def search_everywhere(q: str = Query(default="", max_length=200), db: Session = DB) -> dict[str, list[dict[str, Any]]]:
    """R-SEARCH-03: Cmd+K search, results grouped by domain."""
    return search.search(db, q)


# ---------------------------------------------------------------- recipes


def _known_unit(unit: str) -> str:
    """R-UNIT-01: any unit outside the list is refused, with the right spelling when there is one."""
    if reason := units.refusal(unit):
        raise ValueError(reason)
    return unit.strip()


UNIT = Annotated[
    str,
    AfterValidator(_known_unit),
    Field(description="one of the list", json_schema_extra={"enum": ["", *units.UNITS]}),
]


class IngredientIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    quantity: float | None = None
    unit: UNIT = ""
    detail: str = Field(default="", max_length=160)  # R-ING-01


class RecipeIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    base_servings: int = Field(default=4, ge=1, le=50)
    ingredients: list[IngredientIn] = []
    steps: list[str] = Field(
        default=[],
        description="one text per step; a line « ## Title » above it starts a part, **an ingredient** in bold is found "
        "in the kitchen, the lines « - bullet » and « > tip » below it go with it",
    )  # R-STEPS-02
    tags: list[str] = []
    equipment: list[str] = []
    # R-RATE-01: the last rating; discovery = never rated. Usually set by rating the meal.
    status: Literal["discovery", "again", "improve", "failed"] = "discovery"
    to_change: str | None = Field(
        default=None, max_length=2000
    )  # what to change, status improve only; None = unchanged
    description: str | None = Field(
        default=None, max_length=500, description="what the dish is, in one or two short sentences; None = unchanged"
    )  # R-DESC-01
    notes: str = ""
    source_url: str = ""
    country: str = Field(default="", pattern=r"^([A-Z]{2})?$")  # R-COUNTRY-01: ISO code, "" = unknown
    prep_minutes: int | None = Field(default=None, ge=0, le=1440)  # R-TIME-01: None = unknown
    cook_minutes: int | None = Field(default=None, ge=0, le=1440)
    effort: Literal["", "simple", "normal", "elaborate"] | None = None  # R-EFFORT-01: "" = unknown; None = unchanged
    original_name: str | None = Field(default=None, max_length=200)  # None = unchanged
    # R-FOOD-01: "" = read in the ingredients, "none" = none; None = unchanged.
    main_starch: Literal["", "none", *foods.STARCHES] | None = None  # type: ignore[valid-type]
    main_protein: Literal["", "none", *foods.PROTEINS] | None = None  # type: ignore[valid-type]


READ_AT = "updated_at as it was read; 409 with the current item when it changed since"


class RecipeUpdate(RecipeIn):
    updated_at: datetime | None = Field(default=None, description=READ_AT)  # R-MCP-02: None = not checked


@router.get("/recipes")
def list_recipes(q: str = "", status: str = "", tag: str = "", db: Session = DB) -> list[dict[str, Any]]:
    return [services.recipe_dict(r) for r in services.search_recipes(db, q, status, tag)]


@router.post("/recipes")
def create_recipe(body: RecipeIn, db: Session = DB) -> dict[str, Any]:
    r = services.apply_recipe(Recipe(origin="manual"), body.model_dump(), services.get_config(db).equipment)
    db.add(r)
    db.flush()
    return services.recipe_dict(r)


def _recipe(db: Session, recipe_id: int) -> Recipe:
    r = db.get(Recipe, recipe_id)
    if r is None:
        raise services.not_found("recipe")
    return r


@router.get("/recipes/{recipe_id}")
def get_recipe(recipe_id: int, db: Session = DB) -> dict[str, Any]:
    return services.recipe_dict(_recipe(db, recipe_id))


@router.put("/recipes/{recipe_id}")
def put_recipe(recipe_id: int, body: RecipeUpdate, db: Session = DB) -> dict[str, Any]:
    r = _recipe(db, recipe_id)
    services.check_unchanged(body.updated_at, services.recipe_dict(r))
    services.apply_recipe(r, body.model_dump(), services.get_config(db).equipment)
    db.flush()
    return services.recipe_dict(r)


@router.delete("/recipes/{recipe_id}")
def delete_recipe(recipe_id: int, request: Request, db: Session = DB) -> dict[str, bool]:
    r = _recipe(db, recipe_id)
    photo = r.photo
    services.delete_recipe(db, r)
    photos.remove(settings_of(request).data_dir, photo)
    return {"ok": True}


@router.get("/recipes/{recipe_id}/kitchen")
def recipe_kitchen(
    recipe_id: int, guests: int | None = Query(default=None, ge=1, le=50), db: Session = DB
) -> dict[str, Any]:
    """R-COOK-01: the recipe for the kitchen, quantities for guests (default: its servings). planned: the number the
    kitchen goes back to."""
    r = _recipe(db, recipe_id)
    return {**services.kitchen_dict(r, [], guests or r.base_servings), "planned": r.base_servings}


# ---------------------------------------------------------------- recipe versions (R-VERSION-01)


class VersionIn(BaseModel):
    base_servings: int | None = Field(default=None, ge=1, le=50)
    ingredients: list[IngredientIn] | None = None
    steps: list[str] | None = None
    rating: Literal["", "failed", "improve", "again"] | None = None  # R-RATE-01
    comment: str | None = Field(default=None, max_length=4000)
    unread: bool | None = None  # R-VERSION-03: proposed by the AI, not opened yet


class NewVersionIn(VersionIn):
    """What is not given is copied from the main recipe."""


def _version(r: Recipe, version_id: int) -> RecipeVersion:
    v = next((x for x in r.versions if x.id == version_id), None)
    if v is None:
        raise services.not_found("version")
    return v


@router.get("/recipes/{recipe_id}/versions")
def list_versions(recipe_id: int, db: Session = DB) -> list[dict[str, Any]]:
    r = _recipe(db, recipe_id)
    return [services.version_dict(r, v) for v in r.versions]


@router.post("/recipes/{recipe_id}/versions")
def create_version(recipe_id: int, body: NewVersionIn, db: Session = DB) -> dict[str, Any]:
    """A new version starts as a copy of the main recipe, with what is given in its place (R-REVIEW-01)."""
    r = _recipe(db, recipe_id)
    v = services.new_version(r)
    services.apply_version(v, body.model_dump())
    db.flush()
    return services.version_dict(r, v)


@router.post("/recipes/{recipe_id}/review")
def review_recipe(recipe_id: int, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-REVIEW-01: the recipe read again by the AI. Nothing is saved. version: the corrected recipe, to be kept as
    a new version; null when nothing is wrong."""
    r = _recipe(db, recipe_id)
    if not r.ingredients and not r.steps:
        raise HTTPException(409, "the recipe is empty")
    cfg, secrets = services.get_config(db), services.get_secrets(db)
    llm = request.app.state.llm_factory(cfg, secrets)  # 409 when the key is missing
    try:
        web = request.app.state.web_factory(cfg, secrets, llm)
        out = discovery.review_recipe(cfg, llm, web, services.recipe_to_review(r))
    except Exception as exc:
        log.exception("recipe_review_failed")
        raise HTTPException(502, "the AI could not review the recipe") from exc
    items = [i.model_dump() for i in out.ingredients]
    if out.ok or not services.is_changed(r, out.base_servings, items, out.steps):
        return {"remarks": out.remarks, "version": None}
    if (r.ingredients and not items) or (r.steps and not out.steps):  # half an answer would lose the recipe
        raise HTTPException(502, "the AI could not review the recipe")
    return {
        "remarks": out.remarks,
        "version": {"base_servings": out.base_servings, "ingredients": items, "steps": out.steps},
    }


class DraftIngredientIn(BaseModel):
    name: str = Field(default="", max_length=120)  # empty: the line is being typed
    quantity: float | None = None
    unit: str = ""
    detail: str = Field(default="", max_length=160)


class CompareIn(BaseModel):
    ingredients: list[DraftIngredientIn] = Field(default=[], max_length=200)
    steps: list[str] = Field(default=[], max_length=200)


@router.post("/recipes/{recipe_id}/versions/compare")
def compare_version(recipe_id: int, body: CompareIn, db: Session = DB) -> dict[str, Any]:
    """R-VERSION-02: what a version being typed changes, line by line. Reads only, nothing is saved."""
    return services.compare_draft(_recipe(db, recipe_id), [i.model_dump() for i in body.ingredients], body.steps)


@router.put("/recipes/{recipe_id}/versions/{version_id}")
def put_version(recipe_id: int, version_id: int, body: VersionIn, db: Session = DB) -> dict[str, Any]:
    r = _recipe(db, recipe_id)
    v = _version(r, version_id)
    services.apply_version(v, body.model_dump())
    db.flush()
    return services.version_dict(r, v)


@router.delete("/recipes/{recipe_id}/versions/{version_id}")
def delete_version(recipe_id: int, version_id: int, db: Session = DB) -> dict[str, bool]:
    r = _recipe(db, recipe_id)
    r.versions.remove(_version(r, version_id))
    db.flush()
    return {"ok": True}


@router.post("/recipes/{recipe_id}/versions/{version_id}/promote")
def promote_version(recipe_id: int, version_id: int, db: Session = DB) -> dict[str, Any]:
    """The version becomes the main recipe; the former main recipe is kept as a version."""
    r = _recipe(db, recipe_id)
    services.promote_version(r, _version(r, version_id), services.get_config(db).equipment)
    db.flush()
    return services.recipe_dict(r)


# ---------------------------------------------------------------- photos (R-PHOTO-01..03)


class RecipeImportIn(BaseModel):
    url: str = Field(min_length=8, max_length=500)


@router.post("/recipes/import")
def import_recipe(body: RecipeImportIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-IMPORT-02: the recipe of a web page, written by the AI in the app format: a discovery.

    image_url: the picture of the page, for the browser to shrink and save as the recipe photo (R-PHOTO-01)."""
    url = body.url.strip()
    known = db.scalars(select(Recipe).where(Recipe.source_url == url)).first()
    if known is not None:
        raise HTTPException(409, "recipe already imported from this address")
    html, final_url = webpage.download(url)
    page = webpage.read(final_url, html)
    if not page.recipe and len(page.text) < 200:
        raise HTTPException(422, "no recipe found on this page")
    cfg = services.get_config(db)
    llm = request.app.state.llm_factory(cfg, services.get_secrets(db))
    r = engine.url_to_recipe(db, page, cfg, llm)
    r.source_url = url
    db.flush()
    return {**services.recipe_dict(r), "image_url": page.image}


class StepsIngredientIn(BaseModel):
    name: str = Field(max_length=120)
    quantity: float | None = None
    unit: str = Field(default="", max_length=40)
    detail: str = Field(default="", max_length=160)


class StepsTextIn(BaseModel):
    text: str = Field(max_length=40_000)
    ingredients: list[str] = Field(default=[], max_length=200)


@router.post("/recipes/steps/read")
def read_steps(body: StepsTextIn, db: Session = DB) -> list[dict[str, Any]]:
    """R-STEPS-02: steps being written, as the kitchen will show them. Reads only, nothing is saved."""
    return kitchen.read(kitchen.regroup([body.text]), body.ingredients)


class StepsIn(BaseModel):
    """The recipe as it is in the form, saved or not."""

    name: str = Field(min_length=1, max_length=200)
    original_name: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=500)
    base_servings: int = Field(default=4, ge=1, le=50)
    ingredients: list[StepsIngredientIn] = Field(default=[], max_length=80)
    equipment: list[str] = Field(default=[], max_length=30)


@router.post("/recipes/steps")
def write_steps(body: StepsIn, request: Request, db: Session = DB) -> dict[str, list[str]]:
    """R-STEPS-01: the steps proposed by the AI for a recipe being written. Nothing is saved: the form is filled in,
    to be corrected then saved by hand."""
    cfg, secrets = services.get_config(db), services.get_secrets(db)
    llm = request.app.state.llm_factory(cfg, secrets)  # 409 when the key is missing
    try:
        web = request.app.state.web_factory(cfg, secrets, llm)
        steps = discovery.write_steps(cfg, llm, web, body.model_dump())
    except Exception as exc:
        log.exception("recipe_steps_failed")
        raise HTTPException(502, "the AI gave no steps") from exc
    if not steps:
        raise HTTPException(502, "the AI gave no steps")
    return {"steps": steps}


@router.put("/recipes/{recipe_id}/photo")
def put_photo(
    recipe_id: int, request: Request, data: bytes = Body(media_type="image/jpeg"), db: Session = DB
) -> dict[str, Any]:
    """The photo itself as the request body (JPEG, PNG or WebP), made lighter when it is too big. Replaces the previous
    one."""
    r = _recipe(db, recipe_id)
    data_dir = settings_of(request).data_dir
    old = r.photo
    r.photo = photos.save(data_dir, r.id, data)
    db.flush()
    photos.remove(data_dir, old)
    return services.recipe_dict(r)


@router.delete("/recipes/{recipe_id}/photo")
def delete_photo(recipe_id: int, request: Request, db: Session = DB) -> dict[str, Any]:
    r = _recipe(db, recipe_id)
    old, r.photo = r.photo, ""
    db.flush()
    photos.remove(settings_of(request).data_dir, old)
    return services.recipe_dict(r)


@router.get("/photos/{name}")
def get_photo(name: str, request: Request, db: Session = DB) -> FileResponse:
    path = photos.path_of(settings_of(request).data_dir, name)
    media = photos.MEDIA_TYPES[path.suffix.lstrip(".")]
    # A new photo gets a new name: this one never changes.
    return FileResponse(path, media_type=media, headers={"Cache-Control": "private, max-age=31536000, immutable"})


@router.get("/photo-search")
def photo_search(q: str = Query(min_length=1, max_length=200), db: Session = DB) -> list[dict[str, str]]:
    """R-PHOTO-03: pictures of a dish (its name in q) found by the search providers."""
    word = "recipe" if services.get_config(db).language == "en" else "recette"
    return _pictures(db, f"{q.strip()} {word}")


def _pictures(db: Session, query: str) -> list[dict[str, str]]:
    find = engine.make_image_search(services.get_config(db), services.get_secrets(db))
    if find is None:
        raise HTTPException(409, "no internet search provider: add one in Administration")
    try:
        found = find(query)
    except RuntimeError as exc:
        raise HTTPException(502, "every search provider failed") from exc
    return [{"thumbnail": x.thumbnail, "url": x.url} for x in found[:12]]


@router.get("/photo-proxy")
def photo_proxy(url: str, db: Session = DB) -> Response:  # db: access is checked there (ui only)
    """R-PHOTO-02: a picture of the internet, downloaded by the server so the browser can shrink it."""
    data, media = photos.download(url)
    return Response(data, media_type=media, headers={"Cache-Control": "no-store"})


# ---------------------------------------------------------------- discoveries (R-DISC-01..05)


def _discovery_run(run: DiscoveryRun | None) -> dict[str, Any] | None:
    if run is None:
        return None
    keys = ("id", "status", "trigger", "requested", "added", "tried", "step", "current", "log", "error")
    more = ("current_words", "keywords", "excluded", "combos", "started_at", "finished_at")
    return {k: getattr(run, k) for k in (*keys, *more)}


def _discovery_ready(request: Request, db: Session) -> str:
    """Why the discovery engine cannot run: "" | ai | search."""
    if settings_of(request).fake_llm:
        return ""
    cfg, secrets = services.get_config(db), services.get_secrets(db)
    if not cfg.ai_ready(secrets):
        return "ai"
    return "" if engine.make_search(cfg, secrets) or engine.uses_claude_web_search(cfg) else "search"


@router.get("/discoveries")
def list_discoveries(request: Request, db: Session = DB) -> dict[str, Any]:
    """R-DISC-01: the recipes nobody rated yet, newest first, with the last run of the engine that looks for them."""
    one_moment(db)  # a run that ends meanwhile is seen whole, or not yet
    rows = db.scalars(select(Recipe).where(Recipe.status == DISCOVERY).order_by(Recipe.id.desc())).all()
    cfg = services.get_config(db)
    run = _discovery_run(db.scalar(select(DiscoveryRun).order_by(DiscoveryRun.id.desc()).limit(1)))
    if run is not None:
        run["log"] = discovery.where_now(db, run["log"])  # R-DISC-07
    return {
        "items": [services.recipe_dict(r) for r in rows],
        "target": cfg.discovery_stock,
        "enabled": cfg.discovery_enabled,
        "hour": cfg.discovery_hour,
        "per_day": cfg.discovery_per_day,
        "missing": _discovery_ready(request, db),
        "run": run,
    }


@router.get("/equipment/missing")
def list_missing_equipment(db: Session = DB) -> list[dict[str, Any]]:
    """R-EQUIP-05: appliances absent from the kitchen, with the number and the names of the dishes left out for them."""
    return discovery.missing_equipment(db, services.get_config(db).equipment)


class WordIn(BaseModel):
    word: str = Field(min_length=1, max_length=60)


@router.post("/discoveries/spelling")
def correct_keyword(body: WordIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-DISC-11: the keyword with its spelling corrected by the AI. checked = false: no AI answered, word unchanged."""
    cfg, secrets = services.get_config(db), services.get_secrets(db)
    word = " ".join(body.word.split())
    if not settings_of(request).fake_llm and not cfg.ai_ready(secrets):
        return {"word": word, "checked": False}
    try:
        llm = request.app.state.llm_factory(cfg, secrets)
        return {"word": discovery.correct_word(cfg, llm, word), "checked": True}
    except Exception as exc:  # a convenience: adding a keyword never fails because of it
        log.warning("keyword_spelling_failed", extra={"error": str(exc)})
        return {"word": word, "checked": False}


class DiscoveryRunIn(BaseModel):
    count: int = Field(ge=1, le=50)
    keywords: list[Word] = Field(default=[], max_length=30)  # R-DISC-08: directions of this search
    excluded: list[Word] = Field(default=[], max_length=30)  # R-DISC-09: added to the permanent ones


@router.post("/discoveries/run")
def run_discovery(body: DiscoveryRunIn, request: Request, db: Session = DB) -> dict[str, int]:
    """Look for N new recipes now, even beyond the stock target. 409 when a run goes on or a setting is missing."""
    cfg, secrets = services.get_config(db), services.get_secrets(db)
    llm = request.app.state.llm_factory(cfg, secrets)
    web = request.app.state.web_factory(cfg, secrets, llm)
    if web is None:
        raise HTTPException(409, "no internet search provider: add one in Administration")
    keywords, excluded = equipment.unique(body.keywords), equipment.unique(body.excluded)
    if any(rules.excluded_by([*cfg.discovery_excluded, *excluded], [w]) for w in keywords):
        raise HTTPException(422, "a keyword is also excluded")
    run_id = discovery.start_run(request.app.state.db.sessions, body.count, "manual", keywords, excluded)
    request.app.state.run_discovery(run_id, llm, web)
    return {"run_id": run_id}


@router.post("/discoveries/run/cancel")
def cancel_discovery(request: Request, db: Session = DB) -> dict[str, bool]:
    if not discovery.cancel_run(request.app.state.db.sessions):
        raise HTTPException(409, "no discovery run is going on")
    return {"cancelling": True}


@router.post("/discoveries/{recipe_id}/reject")
def reject_discovery(recipe_id: int, db: Session = DB) -> dict[str, bool]:
    """R-DISC-02: never proposed nor searched again. It joins the failed recipes, hidden, where it can be taken back."""
    services.reject_discovery(_recipe(db, recipe_id))
    return {"ok": True}


# ---------------------------------------------------------------- plates (R-PLATE-04)


@router.get("/plates")
def list_plates(db: Session = DB) -> list[dict[str, Any]]:
    """The plates already made and rated: known (again) and failed. A plate « to improve » is forgotten: not listed."""
    rows = db.scalars(select(Plate).where(Plate.status.in_(("again", "failed"))))
    return sorted((services.plate_dict(db, p) for p in rows), key=lambda p: p["name"].lower())


class PlatePatch(BaseModel):
    component_ids: list[int] | None = None  # None = unchanged
    status: Literal["failed", "again"] | None = None


def _plate(db: Session, plate_id: int) -> Plate:
    p = db.get(Plate, plate_id)
    if p is None:
        raise services.not_found("plate")
    return p


@router.patch("/plates/{plate_id}")
def patch_plate(plate_id: int, body: PlatePatch, db: Session = DB) -> dict[str, Any]:
    p = _plate(db, plate_id)
    if body.component_ids is not None:
        services.change_known_plate(db, p, body.component_ids)
    if body.status is not None:
        p.status = body.status
    db.flush()
    return services.plate_dict(db, p)


@router.delete("/plates/{plate_id}")
def forget_plate(plate_id: int, request: Request, db: Session = DB) -> dict[str, bool]:
    """The plate is forgotten, with its photo: like a plate never made. The meals already planned keep it."""
    p = _plate(db, plate_id)
    photo = p.photo
    db.delete(p)
    db.flush()
    photos.remove(settings_of(request).data_dir, photo)
    return {"ok": True}


@router.put("/plates/{plate_id}/photo")
def put_plate_photo(
    plate_id: int, request: Request, data: bytes = Body(media_type="image/jpeg"), db: Session = DB
) -> dict[str, Any]:
    p = _plate(db, plate_id)
    data_dir = settings_of(request).data_dir
    old, p.photo = p.photo, photos.save(data_dir, p.id, data)
    db.flush()
    photos.remove(data_dir, old)
    return services.plate_dict(db, p)


@router.delete("/plates/{plate_id}/photo")
def delete_plate_photo(plate_id: int, request: Request, db: Session = DB) -> dict[str, Any]:
    p = _plate(db, plate_id)
    old, p.photo = p.photo, ""
    db.flush()
    photos.remove(settings_of(request).data_dir, old)
    return services.plate_dict(db, p)


# ---------------------------------------------------------------- components


class ComponentIngredientIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    quantity_per_person: float | None = None
    unit: UNIT = ""
    detail: str = Field(default="", max_length=160)  # R-ING-01


class ComponentIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    category: Literal["protein", "starch", "vegetable", "sauce"]
    preparation: str = ""
    tags: list[str] = []
    equipment: list[str] = []
    ingredients: list[ComponentIngredientIn] = []
    minutes: int | None = Field(default=None, ge=0, le=1440)  # R-TIME-02: None = unknown
    year_round: bool = False  # R-SEASON-01: frozen, canned…


class ComponentUpdate(ComponentIn):
    updated_at: datetime | None = Field(default=None, description=READ_AT)  # R-MCP-02


@router.get("/components")
def list_components(db: Session = DB) -> list[dict[str, Any]]:
    rows = db.scalars(select(Component).order_by(Component.category, Component.name)).all()
    return [services.component_dict(c) for c in rows]


@router.post("/components")
def create_component(body: ComponentIn, db: Session = DB) -> dict[str, Any]:
    c = services.apply_component(Component(), body.model_dump(), services.get_config(db).equipment)
    db.add(c)
    db.flush()
    return services.component_dict(c)


@router.post("/components/starter")
def add_starter_components(db: Session = DB) -> dict[str, int]:
    """R-PLATE-02: add the missing starter components (everyday basics, quantities to adjust)."""
    return {"added": services.add_starter_components(db, services.get_config(db))}


class ComponentsBulkIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=1000)
    action: Literal["delete", "category"]
    category: Literal["protein", "starch", "vegetable", "sauce"] | None = None


@router.post("/components/bulk")
def bulk_components(body: ComponentsBulkIn, request: Request, db: Session = DB) -> dict[str, int]:
    """R-COMP-01: delete several components, or change their category, all or nothing."""
    if (body.action == "category") != (body.category is not None):
        raise HTTPException(422, "a category goes with the « category » action only")
    pictures = services.forget_plates_with(db, set(body.ids)) if body.action == "delete" else []
    changed = services.bulk_components(db, body.ids, body.category)
    for photo in pictures:
        photos.remove(settings_of(request).data_dir, photo)
    return {"changed": changed}


@router.put("/components/{component_id}")
def put_component(component_id: int, body: ComponentUpdate, db: Session = DB) -> dict[str, Any]:
    c = db.get(Component, component_id)
    if c is None:
        raise services.not_found("component")
    services.check_unchanged(body.updated_at, services.component_dict(c))
    services.apply_component(c, body.model_dump(), services.get_config(db).equipment)
    db.flush()
    return services.component_dict(c)


@router.delete("/components/{component_id}")
def delete_component(component_id: int, request: Request, db: Session = DB) -> dict[str, bool]:
    c = db.get(Component, component_id)
    if c is None:
        raise services.not_found("component")
    pictures = services.forget_plates_with(db, {component_id})
    db.delete(c)
    db.flush()
    for photo in pictures:
        photos.remove(settings_of(request).data_dir, photo)
    return {"ok": True}


@router.get("/units")
def list_units(_db: Session = DB) -> list[str]:
    """R-UNIT-01: the only units of the ingredients of a recipe or a component."""
    return list(units.UNITS)


# ---------------------------------------------------------------- tags (R-TAG-02)


@router.get("/tags")
def list_tags(db: Session = DB) -> list[dict[str, Any]]:
    return services.list_tags(db)


@router.get("/tags/alike")
def alike_tags(db: Session = DB) -> list[list[dict[str, Any]]]:
    """R-TAG-02: the groups of tags that look alike (case, accents, plural), the most used first in each."""
    return services.alike_tags(db)


class MergeTagsIn(BaseModel):
    tags: list[str] = Field(min_length=1, max_length=100)
    keep: str = Field(min_length=1, max_length=60)


@router.post("/tags/merge")
def merge_tags(body: MergeTagsIn, db: Session = DB) -> dict[str, int]:
    """R-TAG-02: « keep » takes the place of the tags given, in every recipe and component."""
    if not body.keep.strip():
        raise HTTPException(422, "a tag cannot be empty")
    return {"changed": services.merge_tags(db, body.tags, body.keep)}


# ---------------------------------------------------------------- ideas


class IdeaIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    note: str = ""


class IdeaNew(IdeaIn):
    once: bool = False  # R-OFF-01: sent again by a phone: the idea of that name is given back


class IdeaUpdate(IdeaIn):
    updated_at: datetime | None = Field(default=None, description=READ_AT)  # R-MCP-02


def _idea_dict(i: Idea) -> dict[str, Any]:
    return {
        "id": i.id,
        "name": i.name,
        "note": i.note,
        "photo_url": photos.url_of(i.photo),
        "recipe_id": i.recipe_id,
        "updated_at": i.updated_at,
    }


@router.get("/ideas")
def list_ideas(db: Session = DB) -> list[dict[str, Any]]:
    return [_idea_dict(i) for i in db.scalars(select(Idea).order_by(Idea.name))]


@router.post("/ideas")
def create_idea(body: IdeaNew, db: Session = DB) -> dict[str, Any]:
    if body.once and (known := db.scalar(select(Idea).where(Idea.name == body.name))):
        return _idea_dict(known)
    i = Idea(name=body.name, note=body.note)
    db.add(i)
    db.flush()
    return _idea_dict(i)


@router.post("/ideas/photo")
def create_idea_with_photo(
    request: Request,
    name: str = Query(min_length=1, max_length=200),
    note: str = Query(default="", max_length=2000),
    once: bool = False,
    data: bytes = Body(media_type="image/jpeg"),
    db: Session = DB,
) -> dict[str, Any]:
    """R-IDEA-01: an idea and its photo in one call: the photo is the body (JPEG, PNG or WebP)."""
    if once and (known := db.scalar(select(Idea).where(Idea.name == name, Idea.photo != ""))):
        return _idea_dict(known)
    i = Idea(name=name, note=note)
    db.add(i)
    db.flush()
    i.photo = photos.save(settings_of(request).data_dir, i.id, data)
    db.flush()
    return _idea_dict(i)


@router.put("/ideas/{idea_id}")
def put_idea(idea_id: int, body: IdeaUpdate, db: Session = DB) -> dict[str, Any]:
    i = db.get(Idea, idea_id)
    if i is None:
        raise services.not_found("idea")
    services.check_unchanged(body.updated_at, _idea_dict(i))
    i.name, i.note = body.name, body.note
    db.flush()
    return _idea_dict(i)


@router.delete("/ideas/{idea_id}")
def delete_idea(idea_id: int, request: Request, db: Session = DB) -> dict[str, bool]:
    i = db.get(Idea, idea_id)
    if i is None:
        raise services.not_found("idea")
    db.delete(i)
    db.flush()
    photos.remove(settings_of(request).data_dir, i.photo)
    return {"ok": True}


@router.post("/ideas/{idea_id}/recipe")
def idea_to_recipe(idea_id: int, request: Request, db: Session = DB) -> dict[str, Any]:
    i = db.get(Idea, idea_id)
    if i is None:
        raise services.not_found("idea")
    if i.recipe_id is not None:
        raise HTTPException(409, "idea already turned into a recipe")
    cfg = services.get_config(db)
    llm = request.app.state.llm_factory(cfg, services.get_secrets(db))
    if not i.photo:
        return services.recipe_dict(engine.idea_to_recipe(db, i, cfg, llm))
    data = photos.path_of(settings_of(request).data_dir, i.photo).read_bytes()
    return services.recipe_dict(engine.photo_to_recipe(db, i, data, cfg, llm))  # R-IMPORT-03


# ---------------------------------------------------------------- weeks


def _now(request: Request) -> datetime:
    now: datetime = request.app.state.clock()
    return now


@router.get("/weeks/current")
def current_week_start(request: Request, db: Session = DB) -> dict[str, Any]:
    """start_date: the week to plan (read only: the week is created by POST /weeks/by-date). R-WEEK-12: going_on, the
    week whose meals are being eaten, and meal, the next one of today."""
    cfg, now = services.get_config(db), _now(request)
    today = today_paris(now)
    return {
        "start_date": upcoming_week_start(today, cfg.week_start_day),
        "today": today,
        "going_on": week_going_on(now, cfg.week_start_day, cfg.week_start_meal),
        "meal": meal_of(now),
    }


@router.get("/weeks/by-date/{start}")
def get_week_by_date(start: date, db: Session = DB) -> dict[str, Any] | None:
    from itadaki.domain.week import align_week_start
    from itadaki.models import Week

    cfg = services.get_config(db)
    week = db.scalar(select(Week).where(Week.start_date == align_week_start(start, cfg.week_start_day)))
    return None if week is None else services.week_dict(db, week)


@router.post("/weeks/by-date/{start}")
def open_week(start: date, db: Session = DB) -> dict[str, Any]:
    """Open a week: created from the typical week the first time, then resumed where it was left."""
    week = services.get_or_create_week(db, start, services.get_config(db))
    return services.week_dict(db, week)


@router.get("/weeks/{week_id}")
def get_week(week_id: int, db: Session = DB) -> dict[str, Any]:
    one_moment(db)  # a run that ends meanwhile is seen whole, or not yet
    return services.week_dict(db, services.load_week(db, week_id))


class WeekPatch(BaseModel):
    checked_habits: list[str] | None = None
    guests: int | None = Field(default=None, ge=0, le=50)  # R-WEEK-09; null = automatic


@router.patch("/weeks/{week_id}")
def patch_week(week_id: int, body: WeekPatch, db: Session = DB) -> dict[str, Any]:
    week = services.load_week(db, week_id)
    if body.checked_habits is not None:
        week.checked_habits = body.checked_habits
        services.list_habits(week, services.get_config(db))
    if "guests" in body.model_fields_set:
        services.set_week_guests(week, body.guests)
    db.flush()
    return services.week_dict(db, week)


@router.post("/weeks/{week_id}/typical")
def load_typical_week(week_id: int, db: Session = DB) -> dict[str, Any]:
    week = services.load_week(db, week_id)
    services.load_typical_week(week, services.get_config(db))
    db.flush()
    return services.week_dict(db, week)


@router.post("/weeks/{week_id}/clear")
def clear_week(week_id: int, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-WEEK-11: a clean sheet: every dish leaves the week, but the fixed meals and the meals already eaten."""
    week = services.load_week(db, week_id)
    removed = services.clear_week(db, week, today_paris(_now(request)))
    db.flush()
    return {**services.week_dict(db, week), "removed": removed}


class SlotPatch(BaseModel):
    covered: bool | None = None
    guests: int | None = Field(default=None, ge=0, le=50)  # null = automatic (R-WEEK-05)
    event: str | None = None
    fixed: str | None = None  # R-WEEK-10: "" = free this week, null = back to the typical week
    off_track: str | None = None
    profile: str | None = None  # R-WEEK-07: id of a profile, "" = normal
    leftovers: int | None = Field(default=None, ge=0, le=20)  # R-LEFT-01
    lunchboxes: int | None = Field(default=None, ge=0, le=20)  # R-LEFT-02
    proposal_id: int | None = None


@router.patch("/weeks/{week_id}/slots/{slot_id}")
def patch_slot(week_id: int, slot_id: int, body: SlotPatch, db: Session = DB) -> dict[str, Any]:
    week = services.load_week(db, week_id)
    services.update_slot(db, week, slot_id, body.model_dump(exclude_unset=True))
    db.flush()
    return services.week_dict(db, week)


@router.get("/weeks/{week_id}/slots/{slot_id}/kitchen")
def slot_kitchen(
    week_id: int, slot_id: int, guests: int | None = Query(default=None, ge=1, le=50), db: Session = DB
) -> dict[str, Any]:
    """R-COOK-01: the dish of a meal for the kitchen, quantities for its guests and its leftovers (or guests when
    given). planned: those of the menu, whatever guests."""
    week = services.load_week(db, week_id)
    slot = next((s for s in week.slots if s.id == slot_id), None)
    if slot is None:
        raise services.not_found("slot")
    recipe, comps = services.dish_of_slot(db, week, slot)
    if recipe is None and not comps:
        raise HTTPException(404, "nothing to cook on this meal")
    cfg = services.get_config(db)
    planned = services.eaters(cfg, slot)
    out = services.kitchen_dict(recipe, comps, guests or planned)
    return {**out, "planned": planned, "leftovers": services.leftovers_for(slot)}  # R-LEFT-01


class RatingIn(BaseModel):
    rating: Literal["", "failed", "improve", "again", "skipped"]  # R-RATE-01, R-RATE-03 (not made); "" clears it
    comment: str = Field(default="", max_length=2000)


@router.put("/weeks/{week_id}/slots/{slot_id}/rating")
def rate_meal(week_id: int, slot_id: int, body: RatingIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-RATE-01: the rating of a meal (the whole meal, not per person), with an optional comment."""
    week = services.load_week(db, week_id)
    slot = next((s for s in week.slots if s.id == slot_id), None)
    if slot is None:
        raise services.not_found("slot")
    services.rate_slot(db, week, slot, body.rating, body.comment, _now(request))
    db.flush()
    return {"slot_id": slot.id, "rating": slot.rating, "comment": slot.rating_comment}


class PushSubscriptionIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=1000)
    keys: dict[str, str]


@router.get("/push/key")
def push_key(db: Session = DB) -> dict[str, str]:
    """R-PUSH-01: the public VAPID key, for the browser to subscribe."""
    return {"public_key": push.public_key(db)}


@router.post("/push/subscriptions")
def push_subscribe(body: PushSubscriptionIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-PUSH-01: this device turns notifications on (its browser's Web Push subscription)."""
    if not body.endpoint.startswith("https://"):
        raise HTTPException(422, "push endpoint must be an https address")
    p256dh, auth = body.keys.get("p256dh", ""), body.keys.get("auth", "")
    if not p256dh or not auth:
        raise HTTPException(422, "push subscription keys missing")
    origin = request.headers.get("origin") or str(request.base_url)
    push.subscribe(db, body.endpoint, p256dh, auth, origin)
    return push_status(db)


class PushEndpointIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=1000)


@router.post("/push/unsubscribe")
def push_unsubscribe(body: PushEndpointIn, db: Session = DB) -> dict[str, Any]:
    push.unsubscribe(db, body.endpoint)
    db.flush()
    return push_status(db)


@router.post("/push/test")
def push_test(db: Session = DB) -> dict[str, Any]:
    """Sends a test notification to every device."""
    delivered, errors = push.send_all(db, "Itadaki", "Notifications OK", "/noter")
    db.flush()
    return {"delivered": delivered, "errors": errors, **push_status(db)}


@router.get("/push/status")
def push_status(db: Session = DB) -> dict[str, Any]:
    """Devices with notifications on, and the state of the morning reminder (R-PUSH-01)."""
    return {"devices": push.device_count(db), "reminder": push.state(db)}


@router.get("/ratings")
def list_ratings(request: Request, db: Session = DB) -> list[dict[str, Any]]:
    """R-RATE-04: past meals of the last 7 days (today excluded) with a dish, rated or not, most recent first."""
    return services.meals_to_rate(db, today_paris(_now(request)))


@router.get("/ratings/pending")
def pending_ratings(request: Request, db: Session = DB) -> list[dict[str, Any]]:
    """R-RATE-01: past meals of the last 7 days (today excluded) with a dish and no rating, most recent first."""
    return services.pending_ratings(db, today_paris(_now(request)))


@router.post("/weeks/{week_id}/place")
def place_dishes(week_id: int, db: Session = DB) -> dict[str, Any]:
    """R-PLACE-01: place the selected dishes on the free meals (the meal planned by the engine first)."""
    week = services.load_week(db, week_id)
    placed = services.place_selected(week, services.get_config(db))
    db.flush()
    return {**services.week_dict(db, week), "placed_now": placed}


class ProposalIn(BaseModel):
    recipe_id: int | None = None
    component_ids: list[int] = []
    once: bool = False  # R-PLACE-07: 409 when the dish is already in the week


@router.post("/weeks/{week_id}/proposals")
def add_proposal(week_id: int, body: ProposalIn, db: Session = DB) -> dict[str, Any]:
    week = services.load_week(db, week_id)
    services.add_manual_proposal(db, week, body.recipe_id, body.component_ids, body.once)
    return services.week_dict(db, week)


class PlateIn(BaseModel):
    component_ids: list[int]


@router.put("/weeks/{week_id}/proposals/{proposal_id}/components")
def change_plate(week_id: int, proposal_id: int, body: PlateIn, db: Session = DB) -> dict[str, Any]:
    """R-PLATE-01: change the components of a composed plate."""
    week = services.load_week(db, week_id)
    services.change_plate(db, week, proposal_id, body.component_ids)
    db.flush()
    return services.week_dict(db, week)


class ProposalPatch(BaseModel):
    status: Literal["proposed", "kept", "rejected"]


@router.patch("/weeks/{week_id}/proposals/{proposal_id}")
def patch_proposal(week_id: int, proposal_id: int, body: ProposalPatch, db: Session = DB) -> dict[str, Any]:
    week = services.load_week(db, week_id)
    services.set_proposal_status(db, week, proposal_id, body.status)
    db.flush()
    return services.week_dict(db, week)


@router.post("/weeks/{week_id}/proposals/{proposal_id}/select")
def select_proposal(week_id: int, proposal_id: int, db: Session = DB) -> dict[str, Any]:
    """R-PLACE-04: ✓ Select: keep the dish and place it at once; placed=false when it fits nowhere (« to place »)."""
    week = services.load_week(db, week_id)
    placed = services.select_proposal(db, week, services.get_config(db), proposal_id)
    db.flush()
    return {**services.week_dict(db, week), "placed": placed}


@router.post("/weeks/{week_id}/proposals/{proposal_id}/other")
def other_dish(week_id: int, proposal_id: int, db: Session = DB) -> dict[str, Any]:
    """R-PROP-02: « Other dish » without AI; 409 when no other dish fits."""
    week = services.load_week(db, week_id)
    engine.other_dish(db, week, services.get_config(db), proposal_id)
    db.flush()
    return services.week_dict(db, week)


@router.delete("/weeks/{week_id}/proposals")
def clear_proposals(week_id: int, db: Session = DB) -> dict[str, Any]:
    """R-PROP-03: « Clear all »: the proposals waiting for a choice go; placed, selected and rejected dishes stay."""
    week = services.load_week(db, week_id)
    removed = services.clear_pending(week)
    db.flush()
    return {**services.week_dict(db, week), "removed": removed}


class ArrangeIn(BaseModel):
    # None: the best days found. Given (position of the meal -> proposal): back to an earlier arrangement.
    meals: dict[int, int] | None = None


@router.post("/weeks/{week_id}/arrange")
def arrange_week(week_id: int, body: ArrangeIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-PLACE-06: the same dishes, on the days with the fewest remarks of the rules. No AI. before: what to send back
    to undo."""
    week = services.load_week(db, week_id)
    cfg, today = services.get_config(db), today_paris(_now(request))
    before = {k: p.id for k, p in arrange.movable(week, today).items()}
    remarks_before = arrange.rule_remarks(db, week, cfg)
    wanted = arrange.best_days(db, week, cfg, today) if body.meals is None else body.meals
    moved = arrange.apply(week, today, wanted)
    db.flush()
    return {
        **services.week_dict(db, week),
        "moved": moved,
        "before": before,
        "remarks": {"before": remarks_before, "after": arrange.rule_remarks(db, week, cfg)},
    }


@router.post("/weeks/{week_id}/engine/cancel")
def cancel_engine(week_id: int, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-ENG-03: the running run is over at once; what the AI still answers is ignored. 409 when nothing runs."""
    services.load_week(db, week_id)
    if not engine.cancel_run(request.app.state.db.sessions, week_id):
        raise HTTPException(409, "the engine is not running for this week")
    return {"cancelled": True}


class EngineIn(BaseModel):
    # One meal only: the dish to replace, or the meal to fill again. Neither: every free meal of the week.
    replace_proposal_id: int | None = None
    slot_id: int | None = None
    instruction: str = Field(default="", max_length=500)


@router.post("/weeks/{week_id}/engine")
def run_engine(week_id: int, body: EngineIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """Start the menu engine in the background. The week shows the run status until it is done.

    This call only reads in its own transaction; the run row is written by one dedicated transaction."""
    week = services.load_week(db, week_id)
    cfg = services.get_config(db)
    # Validate now (no meal to find → 409) rather than in the background job.
    llm = request.app.state.llm_factory(cfg, services.get_secrets(db))  # 409 when the Claude key is missing
    only, replace_id = engine.target_of(week, body.replace_proposal_id, body.slot_id)
    engine.build_input(db, week, cfg, only, replace_id, body.instruction)
    run_id = engine.start_run(
        request.app.state.db.sessions, week.id, body.instruction, RUN_WEEK if only is None else RUN_ONE_MEAL
    )
    request.app.state.run_engine(run_id, llm, only, replace_id)
    return {"run_id": run_id}


@router.post("/weeks/{week_id}/engine/review")
def review_menu(week_id: int, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-MENU-12: the AI reads the menu as it is now and makes its remarks again, in the background. No dish changes.
    409 when there is nothing to read, or when the engine already runs."""
    week = services.load_week(db, week_id)
    llm = request.app.state.llm_factory(services.get_config(db), services.get_secrets(db))
    if not remarks.on_table(week):
        raise HTTPException(409, "no dish to read")
    run_id = engine.start_run(request.app.state.db.sessions, week.id, "", RUN_REVIEW)
    request.app.state.run_review(run_id, llm)
    return {"run_id": run_id}


@router.get("/weeks/{week_id}/engine/trace")
def engine_trace(week_id: int, db: Session = DB) -> dict[str, Any]:
    """R-MENU-07: how the last menu of the week was made: meals, shares, dishes left out, menu and remarks of each
    turn. Empty when no run is finished."""
    services.load_week(db, week_id)
    run = db.scalar(
        select(EngineRun)
        .where(EngineRun.week_id == week_id, EngineRun.status == "done", EngineRun.requested != RUN_REVIEW)
        .order_by(EngineRun.id.desc())
        .limit(1)
    )
    return dict(run.trace) if run is not None else {}


# ---------------------------------------------------------------- shopping list


def _shopping(db: Session, week: Week) -> dict[str, Any]:
    cfg = services.get_config(db)
    out = services.shopping_dict(week, cfg)
    view = products.shopping_view(db, week, cfg)
    for item in out["items"]:  # R-SHOP-05: no aisle chosen by hand: the one of its product
        item["category"] = item["category"] or view["lines"][item["id"]]["aisle"]
    return out | {"products": view}


@router.get("/weeks/{week_id}/shopping")
def get_shopping(week_id: int, db: Session = DB) -> dict[str, Any]:
    return _shopping(db, services.load_week(db, week_id))


@router.post("/weeks/{week_id}/shopping")
def generate_shopping(week_id: int, afresh: bool = False, db: Session = DB) -> dict[str, Any]:
    """R-SHOP-04: what was done by hand is kept, unless `afresh`."""
    week = services.load_week(db, week_id)
    cfg = services.get_config(db)
    services.generate_shopping(db, week, cfg, afresh)
    return _shopping(db, week)


class ShoppingItemIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    quantity: float | None = None
    unit: str = ""
    category: str = ""
    # R-OFF-01: a phone that lost the network sends again: what is already there, to be bought, is not added twice.
    once: bool = False


@router.post("/weeks/{week_id}/shopping/items")
def add_shopping_item(week_id: int, body: ShoppingItemIn, db: Session = DB) -> dict[str, Any]:
    week = services.load_week(db, week_id)
    if not (body.once and services.listed(week, body.name)):
        week.shopping_items.append(ShoppingItem(origin="notepad", **body.model_dump(exclude={"once"})))
    db.flush()
    return _shopping(db, week)


class ShoppingItemPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    quantity: float | None = None
    unit: str | None = None
    category: str | None = None
    bought: bool | None = None  # R-SHOP-08


@router.patch("/weeks/{week_id}/shopping/items/{item_id}")
def patch_shopping_item(week_id: int, item_id: int, body: ShoppingItemPatch, db: Session = DB) -> dict[str, Any]:
    week = services.load_week(db, week_id)
    services.update_shopping_item(db, week, item_id, body.model_dump(exclude_unset=True))
    db.flush()
    return _shopping(db, week)


class BoughtIn(BaseModel):
    items: list[int] = Field(max_length=2000)
    received: bool


@router.put("/weeks/{week_id}/shopping/bought")
def set_bought(week_id: int, body: BoughtIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-SHOP-09: the ids of the lines bought, the others are not. received: the order was received."""
    week = services.load_week(db, week_id)
    services.set_bought(week, body.items, body.received, _now(request))
    db.flush()
    return _shopping(db, week)


class NextOrderIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    none_left: bool = False


@router.post("/shopping/next")
def add_to_next_order(body: NextOrderIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-SHOP-10: a product on the list of the next order, whichever its week is; already on it: nothing more."""
    if not body.name.strip():
        raise HTTPException(422, "name is empty")
    cfg = services.get_config(db)
    week = services.week_to_order(db, cfg, today_paris(_now(request)))
    item = services.add_to_order(db, week, body.name, body.none_left)
    if body.none_left:
        products.none_left(db, week, body.name)
    return {"week_id": week.id, "start_date": week.start_date, "item_id": item.id, "name": item.name}


class StockIn(BaseModel):
    left: bool


@router.put("/weeks/{week_id}/shopping/items/{item_id}/stock")
def answer_stock(week_id: int, item_id: int, body: StockIn, db: Session = DB) -> dict[str, Any]:
    """R-LAST-03: some is left at home (not bought), or none (bought)."""
    week = services.load_week(db, week_id)
    products.answer_stock(db, week, services.get_config(db), item_id, body.left)
    return _shopping(db, week)


class RestockIn(BaseModel):
    left: bool | None  # null = the answer is taken back


@router.put("/weeks/{week_id}/shopping/restock/{product_id}")
def restock(week_id: int, product_id: int, body: RestockIn, db: Session = DB) -> dict[str, Any]:
    """R-LAST-04: a product no recipe uses: some is left, or it goes on the list."""
    week = services.load_week(db, week_id)
    products.restock(db, week, services.get_config(db), product_id, body.left)
    return _shopping(db, week)


@router.delete("/weeks/{week_id}/shopping/items/{item_id}")
def delete_shopping_item(week_id: int, item_id: int, db: Session = DB) -> dict[str, Any]:
    week = services.load_week(db, week_id)
    services.delete_shopping_item(week, item_id)
    db.flush()
    return _shopping(db, week)


class PacksIn(BaseModel):
    packs: int = Field(ge=0, le=99)


@router.put("/weeks/{week_id}/shopping/products/{product_id}")
def set_shopping_packs(week_id: int, product_id: int, body: PacksIn, db: Session = DB) -> dict[str, Any]:
    """R-SHOP-07: so many packs of a product added by hand; 0 takes it off the list."""
    week = services.load_week(db, week_id)
    products.set_packs(db, week, services.get_config(db), product_id, body.packs)
    return _shopping(db, week)


class ShownIn(BaseModel):
    """A product as a store shows it."""

    ean: str = Field(pattern=r"^\d{8,14}$")
    name: str = Field(min_length=1, max_length=200)
    brand: str = Field(default="", max_length=120)
    size: str = Field(default="", max_length=60)  # as written: « 4 x 125 g »
    price: float | None = Field(default=None, gt=0, le=10_000)
    url: str = Field(default="", max_length=1000, pattern=r"^(https?://.*)?$")
    bought: bool = False


class _LinesIn(BaseModel):
    item_ids: list[int] = Field(min_length=1, max_length=50)  # the lines of the list it is bought for
    store_id: str = Field(max_length=40)


class MatchIn(_LinesIn):
    product_id: int  # the one wanted
    found: list[ShownIn] = Field(max_length=100)


class ChoiceIn(_LinesIn):
    product_id: int | None = None  # null: these lines had no product yet (R-CART-10)
    found: ShownIn


@router.post("/weeks/{week_id}/shopping/match")
def match_shopping(week_id: int, body: MatchIn, db: Session = DB) -> dict[str, Any]:
    """R-CART-05: which result of a store to take for a product it does not show, and in how many packs."""
    cfg = services.get_config(db)
    products.store_or_404(cfg, body.store_id)
    found = [f.model_dump() for f in body.found]
    return products.match(db, services.load_week(db, week_id), cfg, body.product_id, body.item_ids, found)


@router.post("/weeks/{week_id}/shopping/choice")
def choose_shopping(week_id: int, body: ChoiceIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-CART-06: the product put in the cart instead is kept for the next weeks."""
    store = products.store_or_404(services.get_config(db), body.store_id)
    week, day = services.load_week(db, week_id), products.today(request.app.state.clock())
    p = products.keep_choice(db, week, store, body.product_id, body.item_ids, body.found.model_dump(), day)
    db.flush()
    return products.one_dict(db, p, _now(request))


# ---------------------------------------------------------------- products (R-PROD-01, R-PROD-02)


class ProductIn(BaseModel):
    ean: str | None = Field(default=None, max_length=14)
    name: str = Field(default="", max_length=200)
    brand: str = Field(default="", max_length=120)
    section: str = Field(default="", max_length=80)
    amount: float | None = Field(default=None, gt=0, le=1_000_000)
    amount_unit: Literal["", "g", "kg", "ml", "cl", "l", "pièce"] = ""
    status: Literal["", "approved", "rejected"] = ""
    reject_reason: str = Field(default="", max_length=200)
    remarks: str = Field(default="", max_length=4000)
    # R-LAST-07; not given = not changed. group: the need it meets, "" = none; every: days, null = the invoices.
    group: str = Field(default="", max_length=80)
    alone: bool = False
    every: int | None = Field(default=None, ge=1, le=365)

    def often(self) -> dict[str, Any]:
        return self.model_dump(include=self.model_fields_set & {"group", "alone", "every"})


def _busy() -> HTTPException:
    return HTTPException(503, "Open Food Facts asks to wait: try again later")


@router.get("/products")
def list_products(request: Request, db: Session = DB) -> list[dict[str, Any]]:
    return products.list_dicts(db, _now(request))


@router.post("/products")
def create_product(body: ProductIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """With a barcode, Open Food Facts gives the name, the brand, the pack and the scores."""
    p = products.Product(name="", brand="", source="user", facts={}, offers=[], status="", reject_reason="", remarks="")
    products.apply(db, p, body.model_dump())
    now = request.app.state.clock()
    if p.ean:
        try:
            facts = request.app.state.food.product(p.ean)
        except Exception as exc:  # the product is kept: it is read later, in the background
            log.info("food_failed", extra={"error": str(exc)})
        else:
            products.use_facts(p, facts, now)
            for s in products.stores_of(facts, services.get_config(db).stores) if facts else []:
                products.offer_of(p, s.id)
    if not p.name:
        raise HTTPException(422, "Open Food Facts does not know this barcode: give the product a name")
    db.add(p)
    db.flush()
    return products.one_dict(db, p, _now(request))


class ProductStatusIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=1000)
    status: Literal["", "approved", "rejected"]


@router.put("/products/status")
def set_product_status(body: ProductStatusIn, db: Session = DB) -> dict[str, int]:
    """R-PROD-04: approve or reject several products, all or nothing; "" = to be judged again."""
    return {"changed": products.set_status(db, body.ids, body.status)}


@router.get("/products/find")
def find_products(
    request: Request, q: Annotated[str, Query(min_length=2, max_length=100)], db: Session = DB
) -> list[dict[str, Any]]:
    """Products of the stores, looked for at Open Food Facts (R-FOOD-01); a barcode gives this very product."""
    cfg = services.get_config(db)
    food = request.app.state.food
    try:
        if product_rules.valid_ean(q.strip()):
            one = food.product(q.strip())
            found = [one] if one else []
        else:
            found = food.search(words=q, stores=[s.name for s in cfg.stores if s.enabled]) or food.search(words=q)
    except products.Busy as exc:
        raise _busy() from exc
    except Exception as exc:
        log.exception("food_search_failed")
        raise HTTPException(502, "Open Food Facts does not answer") from exc
    known = {p.ean: p for p in products.every(db) if p.ean}
    return [
        {
            **{k: f[k] for k in ("ean", "name", "brand", "amount", "amount_unit", "bio")},
            **products.scores(f),
            "stores": [s.id for s in products.stores_of(f, cfg.stores)],
            "product_id": known[f["ean"]].id if f["ean"] in known else None,
        }
        for f in found[:30]
    ]


@router.get("/products/run")
def product_run(db: Session = DB) -> dict[str, Any]:
    """The last run, and how many products are still to be read at Open Food Facts."""
    waiting = sum(1 for p in products.every(db) if p.ean and p.facts_at is None)
    return {"run": product_runs.run_dict(db), "to_read": waiting}


@router.post("/products/run/cancel")
def cancel_product_run(db: Session = DB) -> dict[str, bool]:
    product_runs.cancel_run(db)
    return {"ok": True}


class LinkIn(BaseModel):
    week_id: int | None = None  # only the shopping list of this week


@router.post("/products/link")
def link_products(body: LinkIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-LINK-01: the AI chooses products for the ingredients that have none."""
    if body.week_id is not None:
        services.load_week(db, body.week_id)
    llm = request.app.state.llm_factory(services.get_config(db), services.get_secrets(db))
    run_id = product_runs.start_run(request.app.state.db.sessions, "link")
    request.app.state.run_products(run_id, llm, week_id=body.week_id)
    return {"run_id": run_id}


class AuditIn(BaseModel):
    product_id: int | None = None  # None: the most bought ones, never audited first


@router.post("/products/audit")
def audit_products(body: AuditIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-AUDIT-01"""
    if body.product_id is not None:
        if not products.load(db, body.product_id).ean:
            raise HTTPException(409, "a product without a barcode cannot be audited")
    elif not product_runs.to_audit(db, 1):
        raise HTTPException(409, "no product with scores yet")
    llm = request.app.state.llm_factory(services.get_config(db), services.get_secrets(db))
    run_id = product_runs.start_run(request.app.state.db.sessions, "audit")
    request.app.state.run_products(run_id, llm, product_id=body.product_id)
    return {"run_id": run_id}


@router.get("/products/audits")
def list_audits(db: Session = DB) -> list[dict[str, Any]]:
    return products.audit_dicts(db)


class DecisionIn(BaseModel):
    ean: str | None = Field(default=None, max_length=14)  # the candidate taken; None = the product is kept


@router.post("/products/audits/{audit_id}/decision")
def decide_audit(audit_id: int, body: DecisionIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-AUDIT-02: kept = approved; replaced = the new one is approved and comes first."""
    a = db.get(ProductAudit, audit_id)
    if a is None:
        raise services.not_found("audit")
    if body.ean is None:
        a.decision = "kept"
        a.product.status = product_rules.APPROVED
        a.product.reject_reason = ""
        return products.one_dict(db, a.product, _now(request))
    advised = next((c for c in a.candidates if c["ean"] == body.ean), None)
    if advised is None:
        raise services.not_found("candidate")
    cfg = services.get_config(db)
    facts = {**advised, "categories": [], "stores": [s.name for s in cfg.stores if s.id in advised["stores"]]}
    new = products.add_from_facts(db, facts, cfg, "ai", request.app.state.clock())
    if new.source == "ai" and not new.facts.get("categories"):
        new.facts_at = None  # read whole in the background: a later audit needs its categories
    products.replace_product(db, a.product, new)
    a.decision = "replaced"
    db.flush()
    return products.one_dict(db, new, _now(request))


@router.post("/products/review")
def review_products(request: Request, db: Session = DB) -> dict[str, Any]:
    """R-CLEAN-02: the AI compares the cards to what the internet says, and proposes corrections."""
    if not products.to_review(db, _now(request)):
        raise HTTPException(409, "every card has been reviewed already")
    cfg, secrets = services.get_config(db), services.get_secrets(db)
    llm = request.app.state.llm_factory(cfg, secrets)
    web = request.app.state.web_factory(cfg, secrets, llm)
    run_id = product_runs.start_run(request.app.state.db.sessions, "review")
    request.app.state.run_products(run_id, llm, web=web)
    return {"run_id": run_id}


class ReviewDecisionIn(BaseModel):
    product_ids: list[int] = Field(min_length=1, max_length=5000)
    accept: bool  # False: the card stays as it is


@router.post("/products/review/decision")
def decide_reviews(body: ReviewDecisionIn, db: Session = DB) -> dict[str, int]:
    """R-CLEAN-01: proposals accepted or refused, one or many."""
    return {"count": products.decide_reviews(db, body.product_ids, body.accept)}


@router.get("/products/{product_id}")
def get_product(product_id: int, request: Request, db: Session = DB) -> dict[str, Any]:
    return products.one_dict(db, products.load(db, product_id), _now(request))


@router.put("/products/{product_id}")
def update_product(product_id: int, body: ProductIn, request: Request, db: Session = DB) -> dict[str, Any]:
    p = products.load(db, product_id)
    if not body.name.strip():
        raise HTTPException(422, "a product needs a name")
    products.apply(db, p, body.model_dump())
    products.set_often(db, p, body.often())
    db.flush()
    return products.one_dict(db, p, _now(request))


@router.delete("/products/{product_id}")
def delete_product(product_id: int, request: Request, db: Session = DB) -> dict[str, bool]:
    p = products.load(db, product_id)
    db.delete(p)
    db.flush()
    photos.remove(settings_of(request).data_dir, p.photo)
    return {"ok": True}


@router.put("/products/{product_id}/photo")
def put_product_photo(
    product_id: int, request: Request, data: bytes = Body(media_type="image/jpeg"), db: Session = DB
) -> dict[str, Any]:
    """R-PHOTO-05: like the photo of a recipe. It is shown instead of the one of Open Food Facts."""
    p = products.load(db, product_id)
    data_dir = settings_of(request).data_dir
    old, p.photo = p.photo, photos.save(data_dir, p.id, data)
    db.flush()
    photos.remove(data_dir, old)
    return products.one_dict(db, p, _now(request))


@router.delete("/products/{product_id}/photo")
def delete_product_photo(product_id: int, request: Request, db: Session = DB) -> dict[str, Any]:
    """The one of Open Food Facts, if any, is shown again."""
    p = products.load(db, product_id)
    old, p.photo = p.photo, ""
    db.flush()
    photos.remove(settings_of(request).data_dir, old)
    return products.one_dict(db, p, _now(request))


@router.get("/products/{product_id}/photo-search")
def product_photo_search(
    product_id: int, request: Request, q: str = Query(min_length=1, max_length=330), db: Session = DB
) -> list[dict[str, str]]:
    """R-PHOTO-05: the pictures of its pages at the stores first, then those of the internet for q (brand and name)."""
    p = products.load(db, product_id)
    urls = []
    for o in p.offers:
        try:
            page = request.app.state.read_shop(o.url) if o.url else None
        except Exception as exc:  # most big stores refuse
            log.info("store_page_refused", extra={"store": o.store_id, "error": str(exc)})
            continue
        if page is not None and page.image and not (page.ean and p.ean and page.ean != p.ean):
            urls.append(page.image)
    of_stores = [{"thumbnail": u, "url": u} for u in dict.fromkeys(urls)]
    try:
        found = _pictures(db, q.strip())
    except HTTPException:
        if not of_stores:
            raise
        found = []
    return [*of_stores, *(x for x in found if x["url"] not in urls)]


def _photo_of_store(request: Request, p: products.Product, page: shops.Found | None) -> None:
    """R-PHOTO-05: a product without any photo takes the one of its page at a store. A failure changes nothing."""
    if page is None or not page.image or p.photo or p.facts.get("image"):
        return
    try:
        data, _ = request.app.state.picture(page.image)
        p.photo = photos.save(settings_of(request).data_dir, p.id, data, photos.MAX_DOWNLOAD)
    except Exception as exc:
        log.info("store_photo_failed", extra={"product_id": p.id, "error": str(exc)})


@router.post("/products/{product_id}/facts")
def read_product_facts(product_id: int, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-FOOD-01: scores and composition read again now."""
    p = products.load(db, product_id)
    if not p.ean:
        raise HTTPException(409, "this product has no barcode")
    try:
        products.use_facts(p, request.app.state.food.product(p.ean), request.app.state.clock())
    except products.Busy as exc:
        raise _busy() from exc
    except Exception as exc:
        log.exception("food_failed")
        raise HTTPException(502, "Open Food Facts does not answer") from exc
    db.flush()
    return products.one_dict(db, p, _now(request))


class OfferIn(BaseModel):
    ref: str = Field(default="", max_length=80)
    url: str = Field(default="", max_length=1000, pattern=r"^(https?://.*)?$")
    price: float | None = Field(default=None, gt=0, le=10_000)
    day: date | None = None  # of the price; today when it is not given


class LinkOfProductIn(BaseModel):
    url: str = Field(max_length=1000, pattern=r"^https?://.+$")


@router.post("/products/{product_id}/links")
def add_product_link(product_id: int, body: LinkOfProductIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-PROD-02: the address of the product at a store; the website says which store it is."""
    shop = next((s for s in services.get_config(db).stores if s.enabled and shops.at_store(body.url, s)), None)
    if shop is None:
        raise HTTPException(422, "this address belongs to none of your stores: add the store in Administration")
    known = next((o for o in products.load(db, product_id).offers if o.store_id == shop.id), None)
    return set_offer(product_id, shop.id, OfferIn(ref=known.ref if known else "", url=body.url), request, db)


@router.put("/products/{product_id}/offers/{store_id}")
def set_offer(product_id: int, store_id: str, body: OfferIn, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-PROD-02: the product at a store. An address without a price: the price is read on the page when it lets it."""
    p = products.load(db, product_id)
    products.store_or_404(services.get_config(db), store_id)
    today = products.today(request.app.state.clock())
    price, source = body.price, "user"
    o = products.offer_of(p, store_id)
    if price is None and body.url and body.url != o.url:
        try:
            page = request.app.state.read_shop(body.url)
        except Exception as exc:  # most big stores refuse: the address is kept, the price is typed
            log.info("store_page_refused", extra={"store": store_id, "error": str(exc)})
            page = None
        if page is not None:
            if page.ean and p.ean and page.ean != p.ean:
                raise HTTPException(409, "this page is about another product: its barcode is different")
            price, source = page.price, "page"
            _photo_of_store(request, p, page)
    o.ref, o.url = body.ref.strip(), body.url.strip()
    if body.day is not None and body.day > today:
        raise HTTPException(422, "the price cannot be in the future")
    if price is not None:
        products.add_price(o, body.day or today, price, source)
    db.flush()
    return products.one_dict(db, p, _now(request))


@router.delete("/products/{product_id}/offers/{store_id}")
def delete_offer(product_id: int, store_id: str, request: Request, db: Session = DB) -> dict[str, Any]:
    p = products.load(db, product_id)
    p.offers = [o for o in p.offers if o.store_id != store_id]
    db.flush()
    return products.one_dict(db, p, _now(request))


@router.post("/products/{product_id}/offers/{store_id}/find")
def find_offer(product_id: int, store_id: str, request: Request, db: Session = DB) -> dict[str, Any]:
    """R-CHECK-01: the product looked for at a store. Only the very same product is saved; the others are shown."""
    p = products.load(db, product_id)
    cfg, secrets = services.get_config(db), services.get_secrets(db)
    shop = products.store_or_404(cfg, store_id)
    if not shop.domain:
        raise HTTPException(409, "this store has no website in Administration")
    llm = request.app.state.llm_factory(cfg, secrets)
    web = request.app.state.web_factory(cfg, secrets, llm)
    if web is None:
        raise HTTPException(409, "no internet search provider: add one in Administration")
    try:
        out = shops.find(shop, products.item_of(p), web.search, request.app.state.read_shop)
    except shops.SearchDown as exc:
        raise HTTPException(502, "the internet search does not answer") from exc
    match = out["match"]
    if match is not None:
        o = products.offer_of(p, store_id)
        o.url = match.url
        _photo_of_store(request, p, match)
        if match.price is not None:
            products.add_price(o, products.today(request.app.state.clock()), match.price, "page")
        db.flush()
    return {
        "found": match is not None,
        "tried": out["tried"],
        "close": [vars(f) | {"verdict": v.verdict, "reasons": v.reasons} for f, v in out["close"]],
        "product": products.one_dict(db, p, _now(request)),
    }


async def _invoice_pdf(request: Request) -> bytes:
    data = b""
    async for chunk in request.stream():
        data += chunk
        if len(data) > products.MAX_INVOICE:
            raise products.InvoiceRefused("file too large (5 MB at most)", "size", 413)
    return data


# Not async, and `db` before `data`. Async, it would write from the event loop: while it waits for the base, the whole
# app stops, even the write it waits for. And the access is checked (get_db) before the file is received.
@router.post("/invoices")
def import_invoice(
    store: Annotated[str, Query(max_length=40)], db: Session = DB, data: bytes = Depends(_invoice_pdf)
) -> dict[str, Any]:
    """R-INV-01: the PDF is the body of the request. It is read and forgotten."""
    shop = products.store_or_404(services.get_config(db), store)
    return products.import_invoice(db, shop, products.read_invoice(data))


@router.get("/invoices")
def list_invoices(db: Session = DB) -> dict[str, Any]:
    """R-INV-03: the invoices read, the last time they were fetched, and those still refused with the reason."""
    return invoices.view(db, services.get_config(db))


class RetrievalIn(BaseModel):
    store: str = Field(max_length=40)
    source: Literal["extension", "file"]
    added: int = Field(default=0, ge=0, le=1000)
    known: int = Field(default=0, ge=0, le=1000)
    refused: list[invoices.Refusal] = Field(default=[], max_length=100)


@router.post("/invoices/retrievals")
def add_retrieval(body: RetrievalIn, db: Session = DB) -> dict[str, Any]:
    """R-INV-03: said once at the end by whoever sent the invoices: only they know what was refused."""
    cfg = services.get_config(db)
    products.store_or_404(cfg, body.store)
    invoices.keep(db, body.store, body.source, body.added, body.known, body.refused)
    return invoices.view(db, cfg)


@router.get("/invoices/{invoice_id}")
def get_invoice(invoice_id: int, db: Session = DB) -> dict[str, Any]:
    return invoices.one(db, services.get_config(db), invoice_id)


@router.get("/analysis")
def get_analysis(
    request: Request, days: Annotated[int | None, Query(ge=1, le=3660)] = None, db: Session = DB
) -> dict[str, Any]:
    """R-SPEND: spending and prices of the invoices of the last days, by whole weeks; without days, of all of them. Then
    what a meal costs (`meals`), the prices that move (`movers`: products), the Nutri-Score of what is bought
    (`quality`) and what would do for less (`cheaper`)."""
    return analysis.view(db, services.get_config(db), _now(request), days)


# ---------------------------------------------------------------- ingredients and their products (R-LINK-01)


@router.get("/ingredients")
def list_ingredients(request: Request, db: Session = DB) -> list[dict[str, Any]]:
    return products.ingredient_dicts(db, services.get_config(db), today_paris(_now(request)))


class IngredientLinksIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    product_ids: list[int] | None = Field(default=None, max_length=10)  # the preferred one first
    ignored: bool | None = None
    lasting: bool | None = None  # R-LAST-01; null = by its aisle
    home: products.Home | None = None  # R-LAST-05
    weights: dict[str, Annotated[float, Field(gt=0, le=20_000)]] | None = Field(default=None, max_length=20)


@router.put("/ingredients")
def update_ingredient(body: IngredientLinksIn, request: Request, db: Session = DB) -> list[dict[str, Any]]:
    """What the user chooses is kept: the AI no longer touches it."""
    cfg, today = services.get_config(db), today_paris(_now(request))
    name_key = ingredients.key(body.name)
    info = products.info_of(db, name_key)
    if body.product_ids is not None:
        products.set_links(db, name_key, body.product_ids, "user")
    if body.ignored is not None:
        info.ignored = body.ignored
    if "lasting" in body.model_fields_set:
        info.lasting = body.lasting
    if body.weights is not None:
        info.weights = {units.same(u): w for u, w in body.weights.items()}
    if body.home is not None:
        products.set_home(db, cfg, today, [body.name], body.home)
    db.flush()
    return products.ingredient_dicts(db, cfg, today)


class HomeIn(BaseModel):
    names: list[Annotated[str, Field(min_length=1, max_length=160)]] = Field(min_length=1, max_length=1000)
    home: products.Home


@router.put("/ingredients/home")
def set_ingredients_home(body: HomeIn, request: Request, db: Session = DB) -> list[dict[str, Any]]:
    """R-LAST-05: several ingredients at once: at home, never bought here, or bought when needed."""
    cfg, today = services.get_config(db), today_paris(_now(request))
    products.set_home(db, cfg, today, body.names, body.home)
    return products.ingredient_dicts(db, cfg, today)
