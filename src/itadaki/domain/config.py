"""App configuration document (Administration page). Stored as one JSON value, validated here."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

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


class TypicalSlot(BaseModel):
    key: str
    covered: bool = True
    fixed: str = ""  # fixed meal, free text (« Raviolis »)
    fixed_recipe_id: int | None = None  # optional link: its ingredients then go to the shopping list


class ListItem(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    category: str = ""


def default_typical_week() -> list[TypicalSlot]:
    return [TypicalSlot(key=k) for k in SLOT_KEYS]


class AppConfig(BaseModel):
    language: Literal["fr", "en"] = "fr"
    city: str = ""
    week_start_day: int = Field(default=1, ge=0, le=6)  # 1 = Tuesday
    week_start_meal: Meal = "dinner"
    slot_count: int = Field(default=14, ge=1, le=14)  # R-WEEK-02: consecutive meals in a week
    typical_week: list[TypicalSlot] = Field(default_factory=default_typical_week)
    people: list[Person] = Field(default_factory=list)
    equipment: list[str] = Field(default_factory=list)
    allergies: list[str] = Field(default_factory=list)
    diet: str = ""
    budget_per_week: float | None = None
    max_kcal_per_portion: int | None = None
    known_ratio: int = Field(default=70, ge=0, le=100)  # % of known recipes in proposals
    new_per_week: int = Field(default=2, ge=0, le=14)
    bonus_count: int = Field(default=5, ge=0, le=14)
    max_iterations: int = Field(default=3, ge=1, le=10)
    prompts: dict[str, str] = Field(default_factory=dict)  # overrides of the default AI prompts (D-10)
    llm_model: str = "claude-opus-5-5"
    web_search: Literal["claude", "tavily", "searxng", "none"] = "claude"
    searxng_url: str = ""  # SearXNG instance (JSON format enabled); not a secret
    shopping_categories: list[str] = Field(default_factory=lambda: list(DEFAULT_SHOPPING_CATEGORIES))
    habits: list[ListItem] = Field(default_factory=list)
    consumables: list[ListItem] = Field(default_factory=list)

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
    by the API, never readable with an API token."""

    anthropic_api_key: str = ""
    tavily_api_key: str = ""


def secret_hint(value: str) -> str:
    """What the interface shows of a stored key: its last 4 characters only."""
    return f"…{value[-4:]}" if len(value) >= 12 else ("…" if value else "")
