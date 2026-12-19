"""Structured outputs of the AI steps. Optional fields are nullable, never omitted."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class IngredientOut(BaseModel):
    # R-ING-01: name = what is bought (« Carotte »), detail = how it is cut or prepared (« en julienne »).
    name: str = Field(description="what is bought, without how it is cut, e.g. Carotte")
    quantity: float | None
    unit: str
    detail: str = Field(default="", description="how it is cut or prepared, e.g. en julienne; empty if none")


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


class DiscoveryRecipeOut(RecipeOut):
    """R-DISC-01: the recipe of a discovery, written from one web page."""

    original_name: str = Field(default="", description="title in the language of the dish, e.g. 親子丼 (Oyakodon)")
    tips: str = Field(default="", description="useful tips found in the reviews of the page; empty if none")


class TitleOut(BaseModel):
    name: str = Field(description="name of the dish in French")
    original_name: str = Field(
        default="", description="its name in its own language, with the reading: 親子丼 (Oyakodon)"
    )
    country: str = Field(default="", description="ISO 3166-1 alpha-2 code of the cuisine")


class TitlesOut(BaseModel):
    titles: list[TitleOut]


class DuplicatesOut(BaseModel):
    duplicates: list[str] = Field(description="titles to drop, exactly as given")


class PageOut(BaseModel):
    title: str
    url: str


class PagesOut(BaseModel):
    pages: list[PageOut]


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
