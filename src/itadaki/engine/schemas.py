"""Structured outputs of the AI steps. Optional fields are nullable, never omitted."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class IngredientOut(BaseModel):
    name: str
    quantity: float | None
    unit: str


class RecipeOut(BaseModel):
    name: str
    base_servings: int = Field(ge=1, le=20)
    ingredients: list[IngredientOut]
    steps: list[str]
    tags: list[str]
    equipment: list[str]
    # R-COUNTRY-01: ISO 3166-1 alpha-2 code of the cuisine (« JP »), "" when none.
    country: str = Field(default="", description="ISO 3166-1 alpha-2 code of the cuisine, e.g. JP; empty if none")
    # R-TIME-01
    prep_minutes: int | None = Field(default=None, ge=0, le=1440, description="preparation time in minutes")
    cook_minutes: int | None = Field(default=None, ge=0, le=1440, description="cooking time in minutes")


class MenuItemOut(BaseModel):
    kind: Literal["known", "plate", "new"]
    recipe_id: int | None  # kind = known
    component_ids: list[int]  # kind = plate: protein, starch, vegetable, optional sauce
    new_recipe: RecipeOut | None  # kind = new
    reason: str
    # R-PLACE-01: the meal planned for this dish (slots[].position of the context); None for bonus dishes.
    slot: int | None = Field(default=None, description="slots[].position of the meal planned for this dish")


class MenuOut(BaseModel):
    items: list[MenuItemOut]
    bonus: list[MenuItemOut]


class CritiqueOut(BaseModel):
    ok: bool
    remarks: list[str]
