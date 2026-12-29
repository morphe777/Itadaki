"""App configuration document (Administration page). Stored as one JSON value, validated here."""

from __future__ import annotations

import re
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from itadaki.domain import equipment
from itadaki.domain.timing import Effort

Meal = Literal["lunch", "dinner"]
DAY_KEYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
MEALS: tuple[Meal, Meal] = ("lunch", "dinner")
SLOT_KEYS = tuple(f"{d}-{m}" for d in DAY_KEYS for m in MEALS)

DEFAULT_SHOPPING_CATEGORIES = [
    "Fruits",
    "Légumes",
    "Viande",
    "Poisson",
    "Crèmerie",
    "Épicerie",
    "Boissons",
    "Maison",
    "Hygiène",
    "Autres",
]


def slot_key(weekday: int, meal: str) -> str:
    """weekday: 0 = Monday ... 6 = Sunday."""
    return f"{DAY_KEYS[weekday]}-{meal}"


class Person(BaseModel):
    """Someone who eats at home. Presence drives the default number of guests per slot."""

    name: str = Field(min_length=1, max_length=60)
    dislikes: list[str] = Field(default_factory=list)
    presence: list[str] = Field(default_factory=lambda: list(SLOT_KEYS))

    @field_validator("presence")
    @classmethod
    def _known_slots(cls, v: list[str]) -> list[str]:
        unknown = [k for k in v if k not in SLOT_KEYS]
        if unknown:
            raise ValueError(f"unknown slot keys: {unknown}")
        return v


PROFILE_ICONS = ("dumbbell", "ice-cream", "feather", "heart", "flame", "leaf", "fish", "baby", "party", "briefcase")


class Profile(BaseModel):
    """R-WEEK-07: a kind of meal (« Sport »), with what the menu AI is told about it."""

    id: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")
    name: str = Field(min_length=1, max_length=40)
    icon: Literal[PROFILE_ICONS] = "heart"  # type: ignore[valid-type]
    instruction: str = Field(default="", max_length=500)


def default_profiles() -> list[Profile]:
    return [
        Profile(
            id="sport",
            name="Sport",
            icon="dumbbell",
            instruction="Avant ou après le sport : féculents et protéines, digeste, peu gras.",
        ),
        Profile(
            id="treat",
            name="Plaisir",
            icon="ice-cream",
            instruction="Repas plaisir : un plat généreux que la famille adore.",
        ),
        Profile(
            id="light",
            name="Léger",
            icon="feather",
            instruction="Repas léger : beaucoup de légumes, peu de gras, petites portions de féculents.",
        ),
    ]


Season = Literal["winter", "spring", "summer", "autumn"]


class TypicalSlot(BaseModel):
    key: str
    covered: bool = True
    fixed: str = ""  # fixed meal, free text (« Raviolis »)
    fixed_recipe_id: int | None = None  # optional link: its ingredients then go to the shopping list
    max_minutes: int | None = Field(default=None, ge=1, le=1440)  # R-PLACE-02: preparation + cooking; None = no limit
    max_effort: Effort = "elaborate"  # R-PLACE-02; elaborate = no limit
    leftovers: int = Field(default=0, ge=0, le=20)  # R-LEFT-01: people more to cook for
    lunchboxes: int = Field(default=0, ge=0, le=20)  # R-LEFT-02: a lunch only: people who take it away
    profile: str = ""  # R-WEEK-07: id of a profile; "" = normal
    fixed_seasons: list[Season] = []  # R-WEEK-08: seasons of the fixed meal; empty = all year


AiKind = Literal["anthropic", "openai", "openrouter", "openai_compatible"]
SearchKind = Literal["tavily", "brave", "searxng"]
SearchMode = Literal["all", "rotate", "first"]
PROVIDER_ID = r"^[a-z0-9][a-z0-9-]{0,39}$"

# R-AI-01: base URL of each kind; « openai_compatible » takes the one set in Administration (Mistral, Groq, a
# local server…).
AI_BASE_URLS: dict[str, str] = {
    "openai": "https://api.openai.com/v1",
    "openrouter": "https://openrouter.ai/api/v1",
}


class AiProvider(BaseModel):
    """R-AI-01: an AI provider set in Administration. Its key lives in Secrets under ``ai:<id>``."""

    id: str = Field(pattern=PROVIDER_ID)
    kind: AiKind
    name: str = Field(min_length=1, max_length=60)
    base_url: str = ""  # only for openai_compatible
    model: str = ""  # R-AI-02: the model chosen at this provider

    def secret_name(self) -> str:
        return f"ai:{self.id}"

    def url(self) -> str:
        return (self.base_url if self.kind == "openai_compatible" else AI_BASE_URLS.get(self.kind, "")).rstrip("/")


class AiModel(BaseModel):
    """R-AI-02: the model used by the menu engine and « idea to recipe »: the one of the provider in use."""

    provider_id: str = "anthropic"
    model: str = "claude-opus-5-5"


class SearchProvider(BaseModel):
    """R-SEARCH-01: an internet search provider, used when enabled. Key (if any) in ``search:<id>``."""

    id: str = Field(pattern=PROVIDER_ID)
    kind: SearchKind
    name: str = Field(min_length=1, max_length=60)
    url: str = ""  # SearXNG instance; not a secret
    enabled: bool = True

    def secret_name(self) -> str:
        return f"search:{self.id}"

    def needs_key(self) -> bool:
        return self.kind != "searxng"


def default_ai_providers() -> list[AiProvider]:
    return [AiProvider(id="anthropic", kind="anthropic", name="Anthropic")]


# R-DISC-08/09: a word given to the discovery engine (« airfryer », « street food »).
Word = Annotated[str, Field(max_length=60)]


class ListItem(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    category: str = ""


class Store(BaseModel):
    """R-STORE-01: a shop the products are bought from. domain: its website, to recognise and to look for a product."""

    id: str = Field(pattern=PROVIDER_ID)
    name: str = Field(min_length=1, max_length=60)
    domain: str = Field(default="", max_length=120, pattern=r"^([a-z0-9-]+(\.[a-z0-9-]+)+)?$")
    search_url: str = Field(default="", max_length=300, pattern=r"^(https://.*\{q\}.*)?$")  # opened by the user
    enabled: bool = True
    min_order: float = Field(default=0, ge=0, le=1000)
    fee: float = Field(default=0, ge=0, le=100)  # delivery or preparation


def default_stores() -> list[Store]:
    return [
        Store(id="carrefour", name="Carrefour", domain="carrefour.fr", search_url="https://www.carrefour.fr/s?q={q}"),
        Store(
            id="intermarche",
            name="Intermarché",
            domain="intermarche.com",
            search_url="https://www.intermarche.com/recherche/{q}",
        ),
        Store(id="lafourche", name="La Fourche", domain="lafourche.fr", search_url="https://lafourche.fr/search?q={q}"),
    ]


def default_typical_week() -> list[TypicalSlot]:
    return [TypicalSlot(key=k) for k in SLOT_KEYS]


class AppConfig(BaseModel):
    language: Literal["fr", "en"] = "fr"
    city: str = ""
    week_start_day: int = Field(default=1, ge=0, le=6)  # 1 = Tuesday
    week_start_meal: Meal = "dinner"
    slot_count: int = Field(default=14, ge=1, le=14)  # R-WEEK-02: consecutive meals in a week
    typical_week: list[TypicalSlot] = Field(default_factory=default_typical_week)
    profiles: list[Profile] = Field(default_factory=default_profiles, max_length=20)  # R-WEEK-07
    people: list[Person] = Field(default_factory=list)
    equipment: list[str] = Field(default_factory=list)
    allergies: list[str] = Field(default_factory=list)
    diet: str = ""
    budget_per_week: float | None = None
    max_kcal_per_portion: int | None = None
    new_per_week: int = Field(default=2, ge=0, le=14)  # R-MENU-02: discoveries, at most
    # R-MENU-02: share of the composed plates in the menu, in %; None = as many as the AI likes.
    plates_percent: int | None = Field(default=None, ge=0, le=100)
    new_plates_per_week: int = Field(default=2, ge=0, le=14)  # R-MENU-02: plates never made before
    # R-MENU-04: wished rules; 0 or off = no rule.
    starch_per_week: int = Field(default=3, ge=0, le=14)
    protein_per_week: int = Field(default=2, ge=0, le=14)
    component_per_week: int = Field(default=1, ge=0, le=14)
    no_starch_in_a_row: bool = True
    in_season: bool = True
    recent_weeks: int = Field(default=3, ge=0, le=26)  # a dish served in these weeks is avoided
    shortlist_size: int = Field(default=40, ge=10, le=300)  # dishes shown to the AI, of each kind
    max_iterations: int = Field(default=3, ge=1, le=10)
    prompts: dict[str, str] = Field(default_factory=dict)  # overrides of the default AI prompts (D-10)
    ai_providers: list[AiProvider] = Field(default_factory=default_ai_providers)
    ai_model: AiModel = Field(default_factory=AiModel)
    # R-SEARCH-02: Claude's own web search, only when the model is a Claude model (Anthropic provider).
    claude_web_search: bool = True
    search_providers: list[SearchProvider] = Field(default_factory=list)
    # R-SEARCH-04: every enabled provider at once, each in turn, or the first of the list and the next as a spare.
    search_mode: SearchMode = "all"
    shopping_categories: list[str] = Field(default_factory=lambda: list(DEFAULT_SHOPPING_CATEGORIES))
    habits: list[ListItem] = Field(default_factory=list)
    consumables: list[ListItem] = Field(default_factory=list)
    stores: list[Store] = Field(default_factory=default_stores, max_length=10)  # R-STORE-01
    second_order_saving: float = Field(default=10, ge=0, le=500)  # R-ORDER-01, in euros
    pack_missing: int = Field(default=10, ge=0, le=50)  # R-PACK-01, % of a pack: 510 g is one pack of 500 g
    audit_products: int = Field(default=20, ge=1, le=100)  # R-AUDIT-01, products of one run
    review_products: int = Field(default=0, ge=0, le=100)  # R-CLEAN-02, cards reviewed each night; 0 = none
    # R-PUSH-01: hour of the morning rating reminder, Paris time (« 09:00 »); "" = no reminder.
    rating_reminder: str = Field(default="09:00", pattern=r"^(([01]\d|2[0-3]):[0-5]\d)?$")

    # R-DISC-01..05: discovery engine.
    discovery_enabled: bool = True  # the automatic run of each night
    discovery_stock: int = Field(default=30, ge=0, le=300)  # recipes wanted in stock
    discovery_per_day: int = Field(default=3, ge=1, le=30)  # most recipes added by a day's automatic run
    discovery_hour: str = Field(default="03:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")  # Paris time
    discovery_countries: list[str] = Field(default_factory=lambda: ["JP", "KR"])  # ISO codes, favoured cuisines
    discovery_pages: int = Field(default=5, ge=1, le=15)  # pages read for each title
    discovery_min_rating: float = Field(default=4.0, ge=0, le=5)
    discovery_min_reviews: int = Field(default=5, ge=0, le=1000)  # under this number a rating does not count
    discovery_ideas_share: int = Field(default=30, ge=0, le=100)  # % of the titles taken from the ideas
    discovery_keywords: list[Word] = Field(default_factory=list, max_length=60)  # R-DISC-08: tastes, favoured
    discovery_excluded: list[Word] = Field(default_factory=list, max_length=60)  # R-DISC-09: never looked for

    @field_validator("stores")
    @classmethod
    def _stores(cls, v: list[Store]) -> list[Store]:
        if len({s.id for s in v}) != len(v):
            raise ValueError("store ids must be unique")
        return v

    @field_validator("discovery_keywords", "discovery_excluded")
    @classmethod
    def _words(cls, v: list[str]) -> list[str]:
        return equipment.unique(v)

    @field_validator("discovery_countries")
    @classmethod
    def _country_codes(cls, v: list[str]) -> list[str]:
        codes = [c.strip().upper() for c in v if c.strip()]
        if any(not re.fullmatch(r"[A-Z]{2}", c) for c in codes):
            raise ValueError("countries are ISO 3166-1 alpha-2 codes")
        return list(dict.fromkeys(codes))

    @model_validator(mode="before")
    @classmethod
    def _from_v0_1(cls, data: Any) -> Any:
        """Version 0.1 had one Claude model (llm_model) and one search choice (web_search, searxng_url)."""
        if not isinstance(data, dict) or "ai_model" in data:
            return data
        data = dict(data)
        if "llm_model" in data:
            data["ai_model"] = {"provider_id": "anthropic", "model": data.pop("llm_model")}
        web = data.pop("web_search", None)
        url = data.pop("searxng_url", "")
        if web is not None:
            data["claude_web_search"] = web == "claude"
            if web == "tavily":
                data["search_providers"] = [{"id": "tavily", "kind": "tavily", "name": "Tavily"}]
            elif web == "searxng":
                data["search_providers"] = [{"id": "searxng", "kind": "searxng", "name": "SearXNG", "url": url}]
        return data

    @model_validator(mode="after")
    def _providers_consistent(self) -> AppConfig:
        for providers in (self.ai_providers, self.search_providers):
            ids = [p.id for p in providers]
            if len(ids) != len(set(ids)):
                raise ValueError("provider ids must be unique")
        for p in self.ai_providers:
            if p.kind == "openai_compatible" and not re.match(r"^https?://", p.base_url):
                raise ValueError(f"provider {p.id}: base URL required (http:// or https://)")
        for s in self.search_providers:
            if s.kind == "searxng" and not re.match(r"^https?://", s.url):
                raise ValueError(f"search provider {s.id}: URL required (http:// or https://)")
        return self

    @model_validator(mode="after")
    def _model_in_use(self) -> AppConfig:
        """R-AI-02: each provider keeps its model. Before 0.8.9 only the one in use was stored, in ai_model."""
        provider = self.ai_provider()
        if provider is not None:
            provider.model = provider.model or self.ai_model.model
            self.ai_model.model = provider.model
        return self

    @model_validator(mode="after")
    def _profiles_consistent(self) -> AppConfig:
        """R-WEEK-07: a profile deleted from the list leaves the typical week: its meals are normal again."""
        ids = [p.id for p in self.profiles]
        if len(ids) != len(set(ids)):
            raise ValueError("profile ids must be unique")
        for s in self.typical_week:
            if s.profile not in ids:
                s.profile = ""
        return self

    def store(self, store_id: str) -> Store | None:
        return next((s for s in self.stores if s.id == store_id), None)

    def profile(self, profile_id: str) -> Profile | None:
        return next((p for p in self.profiles if p.id == profile_id), None)

    def ai_provider(self) -> AiProvider | None:
        return next((p for p in self.ai_providers if p.id == self.ai_model.provider_id), None)

    def ai_ready(self, secrets: Secrets) -> bool:
        """R-FOOT-01: the engine can call an AI: a provider and a model are chosen, and the provider's key is set."""
        provider = self.ai_provider()
        return provider is not None and bool(self.ai_model.model) and bool(secrets.get(provider.secret_name()))

    def key_targets(self) -> dict[str, tuple[str, str]]:
        """R-SEC-01: every key the Administration asks for, one per AI provider and one per search provider that needs
        one, with the kind and the address of the service it is sent to."""
        ai = {p.secret_name(): (p.kind, p.url()) for p in self.ai_providers}
        return ai | {s.secret_name(): (s.kind, "") for s in self.search_providers if s.needs_key()}

    def secret_names(self) -> list[str]:
        return list(self.key_targets())

    @field_validator("equipment")
    @classmethod
    def _equipment_list(cls, v: list[str]) -> list[str]:
        return equipment.unique(map(equipment.tidy, v))  # R-EQUIP-02/06

    @field_validator("typical_week")
    @classmethod
    def _full_week(cls, v: list[TypicalSlot]) -> list[TypicalSlot]:
        by_key = {s.key: s for s in v}
        unknown = [k for k in by_key if k not in SLOT_KEYS]
        if unknown:
            raise ValueError(f"unknown slot keys: {unknown}")
        return [by_key.get(k, TypicalSlot(key=k)) for k in SLOT_KEYS]

    def typical(self, key: str) -> TypicalSlot:
        return next(s for s in self.typical_week if s.key == key)

    def default_guests(self, key: str) -> int:
        """R-CFG-01: default guests of a slot = number of people present on it."""
        return sum(1 for p in self.people if key in p.presence)

    def excluded_terms(self) -> list[str]:
        """Allergies and everybody's dislikes: never in a proposed dish."""
        terms = [*self.allergies, *(d for p in self.people for d in p.dislikes)]
        return sorted({t.strip() for t in terms if t.strip()})


class Secrets(BaseModel):
    """API keys of external tools, set in Administration (R-SEC-01). Stored apart from AppConfig: never returned
    by the API, never readable with an API token. One key per provider: ``ai:<id>`` or ``search:<id>``."""

    keys: dict[str, str] = Field(default_factory=dict)

    @model_validator(mode="before")
    @classmethod
    def _from_v0_1(cls, data: Any) -> Any:
        if isinstance(data, dict) and "keys" not in data:
            keys = {}
            if data.get("anthropic_api_key"):
                keys["ai:anthropic"] = data["anthropic_api_key"]
            if data.get("tavily_api_key"):
                keys["search:tavily"] = data["tavily_api_key"]
            return {"keys": keys}
        return data

    def get(self, name: str) -> str:
        return self.keys.get(name, "")


def secret_hint(value: str) -> str:
    """What the interface shows of a stored key: its last 4 characters only."""
    return f"…{value[-4:]}" if len(value) >= 12 else ("…" if value else "")
