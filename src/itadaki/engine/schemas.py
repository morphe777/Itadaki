"""Structured outputs of the AI steps. Optional fields are nullable, never omitted."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from itadaki.domain.products import PACK_UNITS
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


class PhotoRecipeOut(RecipeOut):
    """R-IMPORT-03"""

    readable: bool = Field(description="false when the photo shows neither a recipe that can be read nor a dish")


class StepsOut(BaseModel):
    """R-STEPS-01"""

    steps: list[str] = Field(description="the steps in order, one action or two each, without a number in front")


class RecipeReviewOut(BaseModel):
    """R-REVIEW-01: a recipe read again, and the whole recipe corrected."""

    ok: bool = Field(description="true when nothing is really wrong; the recipe is then given back as it is")
    remarks: list[str] = Field(description="one short sentence per correction: what, and why; empty when ok")
    base_servings: int = Field(ge=1, le=50)
    ingredients: list[IngredientOut] = Field(description="all of them, those not corrected given back word for word")
    steps: list[str] = Field(description="all of them, in order, without a number; not corrected: word for word")


class UnitWeightOut(BaseModel):
    unit: str
    grams: float = Field(gt=0, le=20_000)


class LinkOut(BaseModel):
    """R-LINK-01: the products that serve as one ingredient."""

    id: int
    products: list[str] = Field(description="ids of the products, the best first, 3 at most; empty when none is right")
    never_bought: bool = Field(description="true only for what no one buys: tap water, ice cubes")
    weights: list[UnitWeightOut] = Field(description="usual weight in grams of one unit, for each unit of units")
    search: str = Field(description="1 to 3 words to look for it in a shop, without brand; for when products is empty")


class LinksOut(BaseModel):
    ingredients: list[LinkOut]


class PointOut(BaseModel):
    good: bool
    text: str = Field(description="one short sentence")


class BetterOut(BaseModel):
    id: str = Field(description="id of a candidate")
    reason: str = Field(description="what it does better, and what it does less well, in one sentence")


class AuditOut(BaseModel):
    """R-AUDIT-01, R-COMPO-01"""

    summary: str = Field(description="the opinion in one or two short sentences")
    points: list[PointOut] = Field(description="what the composition shows, 5 at most, the most useful first")
    better: list[BetterOut] = Field(description="candidates really better, the best first, 3 at most; empty if none")


class ProductCardOut(BaseModel):
    """R-CLEAN-01: a product as it should be written; what is right is given back word for word."""

    id: str = Field(description="products[].id")
    ok: bool = Field(description="true when nothing is wrong")
    name: str
    brand: str
    aisle: str = Field(description="one of aisles, word for word")
    amount: float | None = Field(description="what one pack holds; null when not known")
    amount_unit: str = Field(description="empty without amount", json_schema_extra={"enum": ["", *PACK_UNITS]})
    reason: str = Field(description="what is wrong and why, in one short sentence; empty when ok")
    proofs: list[int] = Field(
        default_factory=list, description="n of the pages of web that prove the pack or the correction, 3 at most"
    )


class GroupOut(BaseModel):
    id: str = Field(description="products[].id")
    group: str = Field(description="what it is bought for, in a few words; empty when it is not clear")


class GroupsOut(BaseModel):
    """R-LAST-07"""

    products: list[GroupOut]


class ProductCardsOut(BaseModel):
    products: list[ProductCardOut]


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
