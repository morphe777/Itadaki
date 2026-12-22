"""Structured outputs of the AI steps. Optional fields are nullable, never omitted."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from itadaki.domain.units import UNITS

# R-EFFORT-01: the scale is described here, so that it holds with prompts rewritten in Administration.
EFFORT = (
    "effort for a home cook: simple = few steps, one cooking, hardly any watching; normal = an everyday recipe; "
    "elaborate = several preparations or techniques, long or careful work"
)


# R-DESC-01
DESCRIPTION = (
    "what the dish is, for someone who does not know its name: one or two short sentences in the language of the "
    "recipe, main ingredients, cooking and taste; no praise, 200 characters at most"
)


class IngredientOut(BaseModel):
    # R-ING-01: name = what is bought (« Carotte »), detail = how it is cut or prepared (« en julienne »).
    name: str = Field(description="what is bought, without how it is cut, e.g. Carotte")
    quantity: float | None
    # R-UNIT-01: asked from the list. An answer outside it does not lose the recipe: the form will say it.
    unit: str = Field(description="empty when there is no quantity", json_schema_extra={"enum": ["", *UNITS]})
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
    effort: Literal["", "simple", "normal", "elaborate"] = Field(default="", description=EFFORT)
    description: str = Field(default="", description=DESCRIPTION)


class StepsOut(BaseModel):
    """R-STEPS-01"""

    steps: list[str] = Field(description="the steps in order, one action or two each, without a number in front")


class EstimateOut(BaseModel):
    id: str = Field(description="recipes[].id")
    prep_minutes: int = Field(ge=0, le=1440, description="preparation time in minutes")
    cook_minutes: int = Field(ge=0, le=1440, description="cooking time in minutes, 0 when nothing is cooked")
    effort: Literal["simple", "normal", "elaborate"] = Field(description=EFFORT)
    # A default, so that an answer without it still gives the times.
    description: str = Field(default="", description=DESCRIPTION)


class EstimatesOut(BaseModel):
    """R-ESTIM-01, R-DESC-01"""

    recipes: list[EstimateOut]


class DiscoveryRecipeOut(RecipeOut):
    """R-DISC-01: the recipe of a discovery, written from one web page."""

    original_name: str = Field(default="", description="original title in the Latin alphabet, e.g. Oyakodon")
    tips: str = Field(default="", description="useful tips found in the reviews of the page; empty if none")


class TitleOut(BaseModel):
    name: str = Field(description="name of the dish in French")
    original_name: str = Field(default="", description="its original name in the Latin alphabet: Oyakodon")
    country: str = Field(default="", description="ISO 3166-1 alpha-2 code of the cuisine")
    equipment: list[str] = Field(
        default_factory=list, description="appliances without which the dish is impossible; no pan nor utensil"
    )
    combo: int = Field(default=0, description="combos[].id this dish comes from; 0 if none")


class WordOut(BaseModel):
    word: str = Field(description="the keyword with its spelling corrected")


class ComboOut(BaseModel):
    words: list[str] = Field(description="2 to 4 short keywords")


class CombosOut(BaseModel):
    """R-DISC-10: the keywords of the next search."""

    combos: list[ComboOut]


class TitlesOut(BaseModel):
    titles: list[TitleOut]


class DuplicatesOut(BaseModel):
    duplicates: list[str] = Field(description="titles to drop, exactly as given")
    excluded: list[str] = Field(
        default_factory=list, description="titles that belong to something excluded, exactly as given"
    )


class PageOut(BaseModel):
    title: str
    url: str


class PagesOut(BaseModel):
    pages: list[PageOut]


class ChoiceOut(BaseModel):
    slot: int = Field(description="meals[].slot of the meal")
    dish: str = Field(default="", description="dishes[].ref of the dish; empty for a composed plate")
    components: list[int] = Field(
        default_factory=list,
        description="composed plate: ids of a protein, a starch, 1 to 4 different vegetables, optional sauce",
    )
    reason: str = Field(default="", description="one short sentence: why this dish on this meal")


class ChefOut(BaseModel):
    """The menu: one choice per meal, taken in the lists given (R-MENU-06)."""

    meals: list[ChoiceOut]


class SlotRemarkOut(BaseModel):
    # short has a default so that an answer without it still passes, but it is asked for: left optional, the models
    # skip it.
    model_config = ConfigDict(json_schema_extra={"required": ["slot", "text", "short"]})

    slot: int | None = Field(description="menu[].slot of the meal to change; null for the whole week")
    text: str = Field(
        description="one or two short sentences. Never the day, the meal nor the name of its dish: they are shown "
        "beside it. The one or two most important words or groups of words between ** **"
    )
    short: str = Field(
        default="",
        description="the same problem in 2 to 5 words, 40 characters at most, in the language of text; neither the "
        "meal nor the solution (« Deux volailles de suite »)",
    )


class MenuCritiqueOut(BaseModel):
    ok: bool
    remarks: list[SlotRemarkOut]


class CritiqueOut(BaseModel):
    ok: bool
    remarks: list[str]
