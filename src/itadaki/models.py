"""Database tables. Vocabulary follows the app glossary (recipe, component, week, slot, meal...)."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any, ClassVar

from sqlalchemy import JSON, Date, DateTime, Float, ForeignKey, Integer, String, Text, TypeDecorator, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class UTCDateTime(TypeDecorator[datetime]):
    """A UTC timestamp. SQLite drops the time zone: it is put back on read, so the API always sends « +00:00 »
    (without it, browsers read the date as local time)."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect: Any) -> datetime | None:
        if value is not None and value.tzinfo is not None:
            value = value.astimezone(UTC)
        return value

    def process_result_value(self, value: datetime | None, dialect: Any) -> datetime | None:
        if value is not None and value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value


def utcnow() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    type_annotation_map: ClassVar[dict[Any, Any]] = {
        dict[str, Any]: JSON,
        list[Any]: JSON,
        list[str]: JSON,
        list[int]: JSON,
    }


class Setting(Base):
    """Key/value store: the app configuration document, the admin password hash."""

    __tablename__ = "settings"
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[dict[str, Any]] = mapped_column(JSON)


class UiSession(Base):
    __tablename__ = "ui_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)


class ApiToken(Base):
    """Bearer token for AI agents and scripts (MCP, API). Stored hashed."""

    __tablename__ = "api_tokens"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    scope: Mapped[str] = mapped_column(String(8))  # read | write
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Recipe(Base):
    __tablename__ = "recipes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    base_servings: Mapped[int] = mapped_column(Integer, default=4)
    steps: Mapped[list[str]] = mapped_column(JSON, default=list)
    tags: Mapped[list[str]] = mapped_column(JSON, default=list)
    equipment: Mapped[list[str]] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(16), default="discovery")  # R-RATE-01: discovery | RATINGS
    notes: Mapped[str] = mapped_column(Text, default="")
    source_url: Mapped[str] = mapped_column(String(500), default="")
    origin: Mapped[str] = mapped_column(String(16), default="manual")  # manual | import | ai
    photo: Mapped[str] = mapped_column(String(64), default="")  # R-PHOTO-01: file name in <data_dir>/photos
    country: Mapped[str] = mapped_column(String(2), default="")  # R-COUNTRY-01: ISO 3166-1 alpha-2, "" = unknown
    prep_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)  # R-TIME-01: None = unknown
    cook_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    effort: Mapped[str] = mapped_column(String(10), default="")  # R-EFFORT-01: "" = unknown
    description: Mapped[str] = mapped_column(Text, default="")  # R-DESC-01: what the dish is, in a sentence or two
    to_change: Mapped[str] = mapped_column(Text, default="")  # R-RATE-01: what to change, « to improve » only
    source_rating: Mapped[float | None] = mapped_column(Float, nullable=True)  # R-DISC-03: of its page, out of 5
    source_reviews: Mapped[int] = mapped_column(Integer, default=0)
    original_name: Mapped[str] = mapped_column(String(200), default="")  # R-DISC-06: original title, in our alphabet
    # R-FOOD-01: set by hand; "" = read in the ingredients, "none" = none.
    main_starch: Mapped[str] = mapped_column(String(16), default="")
    main_protein: Mapped[str] = mapped_column(String(16), default="")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    ingredients: Mapped[list[RecipeIngredient]] = relationship(
        back_populates="recipe", cascade="all, delete-orphan", order_by="RecipeIngredient.position"
    )
    versions: Mapped[list[RecipeVersion]] = relationship(cascade="all, delete-orphan", order_by="RecipeVersion.number")


class RecipeIngredient(Base):
    __tablename__ = "recipe_ingredients"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    recipe_id: Mapped[int] = mapped_column(ForeignKey("recipes.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    name: Mapped[str] = mapped_column(String(120))
    quantity: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit: Mapped[str] = mapped_column(String(24), default="")
    detail: Mapped[str] = mapped_column(String(160), default="")  # R-ING-01: « en julienne »
    recipe: Mapped[Recipe] = relationship(back_populates="ingredients")


class RecipeVersion(Base):
    """R-VERSION-01: a dated variant of a recipe (ingredients, steps, servings), with a rating and a comment."""

    __tablename__ = "recipe_versions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    recipe_id: Mapped[int] = mapped_column(ForeignKey("recipes.id", ondelete="CASCADE"), index=True)
    number: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    base_servings: Mapped[int] = mapped_column(Integer, default=4)
    ingredients: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    steps: Mapped[list[str]] = mapped_column(JSON, default=list)
    rating: Mapped[str] = mapped_column(String(8), default="")  # R-RATE-01: "" | failed | improve | again
    comment: Mapped[str] = mapped_column(Text, default="")
    unread: Mapped[bool] = mapped_column(default=False)  # R-VERSION-03


class Component(Base):
    """Building block of a composed plate (D-11, D-19): protein, starch, vegetable or sauce."""

    __tablename__ = "components"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(16))  # protein | starch | vegetable | sauce
    preparation: Mapped[str] = mapped_column(Text, default="")
    tags: Mapped[list[str]] = mapped_column(JSON, default=list)
    equipment: Mapped[list[str]] = mapped_column(JSON, default=list)
    minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)  # R-TIME-02: preparation + cooking
    year_round: Mapped[bool] = mapped_column(default=False)  # R-SEASON-01: frozen, canned…: no season
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    ingredients: Mapped[list[ComponentIngredient]] = relationship(
        back_populates="component", cascade="all, delete-orphan", order_by="ComponentIngredient.position"
    )


class ComponentIngredient(Base):
    __tablename__ = "component_ingredients"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    component_id: Mapped[int] = mapped_column(ForeignKey("components.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    name: Mapped[str] = mapped_column(String(120))
    quantity_per_person: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit: Mapped[str] = mapped_column(String(24), default="")
    detail: Mapped[str] = mapped_column(String(160), default="")  # R-ING-01: « en julienne »
    component: Mapped[Component] = relationship(back_populates="ingredients")


class Plate(Base):
    """R-PLATE-04: a combination of components already eaten and rated. again = a known plate, kept with the recipes;
    failed = never proposed again; improve = forgotten: like a plate never made."""

    __tablename__ = "plates"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    key: Mapped[str] = mapped_column(String(200), unique=True)  # sorted component ids: « 3-14-25 »
    component_ids: Mapped[list[int]] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(16))  # R-RATE-01: failed | improve | again
    photo: Mapped[str] = mapped_column(String(64), default="")
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class Idea(Base):
    """A dish name only (« Tajine de légumes »), turned into a full recipe by the AI when kept."""

    __tablename__ = "ideas"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    note: Mapped[str] = mapped_column(Text, default="")
    photo: Mapped[str] = mapped_column(String(80), default="")  # R-IDEA-01: file name, like the photo of a recipe
    recipe_id: Mapped[int | None] = mapped_column(ForeignKey("recipes.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class IngredientCategory(Base):
    """Shopping category remembered for an ingredient name (normalized), set during list review."""

    __tablename__ = "ingredient_categories"
    name_key: Mapped[str] = mapped_column(String(120), primary_key=True)
    category: Mapped[str] = mapped_column(String(80))


class Week(Base):
    __tablename__ = "weeks"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    start_date: Mapped[date] = mapped_column(Date, unique=True)
    # One-off needs: no longer used (removed in 0.4), kept so the old data stays.
    needs: Mapped[str] = mapped_column(Text, default="")
    checked_habits: Mapped[list[str]] = mapped_column(JSON, default=list)
    # R-MENU-09: {position, short, text}; a plain sentence before 0.7.
    # R-MENU-12: with who made it (by) and its dish since 0.8.1.
    engine_remarks: Mapped[list[Any]] = mapped_column(JSON, default=list)
    reviewed: Mapped[dict[str, str]] = mapped_column(JSON, default=dict)  # R-MENU-12: the menu the AI last read
    # R-SHOP-04: lines of the menu deleted by hand: key of the ingredient -> what the menu asked for then.
    shopping_removed: Mapped[dict[str, str]] = mapped_column(JSON, default=dict)
    shopping_generated_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    shopping_received_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)  # R-SHOP-09
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    slots: Mapped[list[Slot]] = relationship(
        back_populates="week", cascade="all, delete-orphan", order_by="Slot.position"
    )
    proposals: Mapped[list[Proposal]] = relationship(
        back_populates="week", cascade="all, delete-orphan", order_by="Proposal.id"
    )
    shopping_items: Mapped[list[ShoppingItem]] = relationship(
        back_populates="week", cascade="all, delete-orphan", order_by="ShoppingItem.id"
    )


class Slot(Base):
    """One of the 14 slots of a week. Holds the meal placed on it, if any."""

    __tablename__ = "slots"
    __table_args__ = (UniqueConstraint("week_id", "position"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    week_id: Mapped[int] = mapped_column(ForeignKey("weeks.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer)  # 0..13, in time order
    day: Mapped[date] = mapped_column(Date)
    meal: Mapped[str] = mapped_column(String(8))  # lunch | dinner
    covered: Mapped[bool] = mapped_column(default=True)
    # R-WEEK-05: None = automatic (people present at this meal, from Administration); a number = set by hand.
    guests: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None)
    event: Mapped[str] = mapped_column(String(200), default="")
    fixed: Mapped[str] = mapped_column(String(200), default="")  # fixed meal from the typical week
    fixed_recipe_id: Mapped[int | None] = mapped_column(ForeignKey("recipes.id", ondelete="SET NULL"), nullable=True)
    proposal_id: Mapped[int | None] = mapped_column(ForeignKey("proposals.id", ondelete="SET NULL"), nullable=True)
    off_track: Mapped[str] = mapped_column(String(200), default="")  # meal outside tracking, free text
    profile: Mapped[str] = mapped_column(String(40), default="")  # R-WEEK-07: id of a profile of Administration
    leftovers: Mapped[int] = mapped_column(Integer, default=0)  # R-LEFT-01: people more to cook for
    lunchboxes: Mapped[int] = mapped_column(Integer, default=0)  # R-LEFT-02: a lunch only: people who take it away
    # R-WEEK-06: covered, fixed meal, profile or leftovers changed by hand; until then it follows the typical week.
    by_hand: Mapped[bool] = mapped_column(default=False)
    # R-RATE-01: rating of the meal ("" | failed | improve | again), optional comment. R-RATE-03: skipped = not made.
    rating: Mapped[str] = mapped_column(String(8), default="")
    rating_comment: Mapped[str] = mapped_column(Text, default="")
    rated_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # R-RATE-04: {dish, status, to_change} before this rating; None = not rated, or rated before 1.0.7.
    former: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True), nullable=True, default=None)
    week: Mapped[Week] = relationship(back_populates="slots")


class Proposal(Base):
    """A dish proposed for the week (by the engine or by hand): a recipe or a composed plate."""

    __tablename__ = "proposals"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    week_id: Mapped[int] = mapped_column(ForeignKey("weeks.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(8))  # recipe | plate
    recipe_id: Mapped[int | None] = mapped_column(ForeignKey("recipes.id", ondelete="SET NULL"), nullable=True)
    component_ids: Mapped[list[int]] = mapped_column(JSON, default=list)
    source: Mapped[str] = mapped_column(String(12))  # known | plate | new | manual
    status: Mapped[str] = mapped_column(String(10), default="proposed")  # proposed | kept | rejected
    # R-PLACE-01: position of the slot the engine planned this dish for; None when it planned none.
    planned_position: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None)
    reason: Mapped[str] = mapped_column(Text, default="")
    week: Mapped[Week] = relationship(back_populates="proposals")
    recipe: Mapped[Recipe | None] = relationship()


class ShoppingItem(Base):
    __tablename__ = "shopping_items"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    week_id: Mapped[int] = mapped_column(ForeignKey("weeks.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    quantity: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit: Mapped[str] = mapped_column(String(24), default="")
    category: Mapped[str] = mapped_column(String(80), default="")
    origin: Mapped[str] = mapped_column(String(12))  # menu | habit | consumable | notepad
    detail: Mapped[str] = mapped_column(Text, default="")  # which meals need it
    # R-SHOP-04: what the line comes from, whatever its name has become: an ingredient of the menu, a habit.
    key: Mapped[str] = mapped_column(String(160), default="")
    asked: Mapped[str] = mapped_column(String(200), default="")  # quantity and unit of the menu, before any change
    bought: Mapped[bool] = mapped_column(default=False)  # R-SHOP-08
    week: Mapped[Week] = relationship(back_populates="shopping_items")


RUN_WEEK, RUN_ONE_MEAL, RUN_REVIEW = 0, 1, 2  # every free meal, one meal, the menu read again (R-MENU-12)


class EngineRun(Base):
    __tablename__ = "engine_runs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    week_id: Mapped[int] = mapped_column(ForeignKey("weeks.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(10), default="running")  # running | done | failed | cancelled
    cancel_requested: Mapped[bool] = mapped_column(default=False)  # R-ENG-03: since 0.8.7 status alone tells it
    requested: Mapped[int] = mapped_column(Integer, default=0)  # what it does: RUN_*
    instruction: Mapped[str] = mapped_column(Text, default="")
    iterations: Mapped[int] = mapped_column(Integer, default=0)
    remarks: Mapped[list[str]] = mapped_column(JSON, default=list)
    error: Mapped[str] = mapped_column(Text, default="")
    trace: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # R-MENU-07: how the menu was made
    # R-ENG-02: progress shown while it runs: step (prepare | compose | check | critique | save), turn, max turns.
    step: Mapped[str] = mapped_column(String(10), default="")
    max_turns: Mapped[int] = mapped_column(Integer, default=0)
    step_started_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    started_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class Discovery(Base):
    """R-DISC-02: a title the discovery engine worked on, kept so that it is never searched again.

    status: used (its recipe is in the base, a discovery until it is rated) | discarded (no complete recipe found) |
    rejected (by the user, before 0.8.5: a rejected discovery is now a failed recipe)."""

    __tablename__ = "discoveries"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    original_name: Mapped[str] = mapped_column(String(200), default="")
    country: Mapped[str] = mapped_column(String(2), default="")
    status: Mapped[str] = mapped_column(String(10), index=True)
    reason: Mapped[str] = mapped_column(Text, default="")  # why a title was discarded
    missing_equipment: Mapped[list[str]] = mapped_column(JSON, default=list)  # R-EQUIP-05: what it lacked
    idea_id: Mapped[int | None] = mapped_column(ForeignKey("ideas.id", ondelete="SET NULL"), nullable=True)
    recipe_id: Mapped[int | None] = mapped_column(ForeignKey("recipes.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class DiscoveryRun(Base):
    __tablename__ = "discovery_runs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    status: Mapped[str] = mapped_column(String(10), default="running")  # running | done | failed | cancelled
    trigger: Mapped[str] = mapped_column(String(8))  # auto | manual
    requested: Mapped[int] = mapped_column(Integer)
    added: Mapped[int] = mapped_column(Integer, default=0)
    tried: Mapped[int] = mapped_column(Integer, default=0)
    step: Mapped[str] = mapped_column(String(10), default="")  # keywords | titles | search | write | check | photo
    current: Mapped[str] = mapped_column(String(200), default="")  # title being worked on
    current_words: Mapped[list[str]] = mapped_column(JSON, default=list)  # R-DISC-12: the combination it comes from
    log: Mapped[list[dict[str, str]]] = mapped_column(JSON, default=list)  # title, result, reason
    keywords: Mapped[list[str]] = mapped_column(JSON, default=list)  # R-DISC-08: asked for this search only
    excluded: Mapped[list[str]] = mapped_column(JSON, default=list)  # R-DISC-09: for this search only
    combos: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)  # R-DISC-10: words, tried, found
    error: Mapped[str] = mapped_column(Text, default="")
    cancel_requested: Mapped[bool] = mapped_column(default=False)
    started_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class ProductGroup(Base):
    """R-LAST-07: products that meet the same need, whatever the brand: toilet paper, toothpaste."""

    __tablename__ = "product_groups"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    name_key: Mapped[str] = mapped_column(String(80), unique=True)  # ingredients.key()
    every: Mapped[int | None] = mapped_column(Integer, nullable=True)  # days, written by hand; None = the invoices


class Product(Base):
    """R-PROD-01: a real article of a shop, known by its barcode when it has one."""

    __tablename__ = "products"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ean: Mapped[str | None] = mapped_column(String(14), unique=True, nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    brand: Mapped[str] = mapped_column(String(120), default="")
    section: Mapped[str] = mapped_column(String(80), default="")  # as written; read with rules.aisle (R-PROD-03)
    amount: Mapped[float | None] = mapped_column(Float, nullable=True)  # what a pack holds
    amount_unit: Mapped[str] = mapped_column(String(24), default="")
    status: Mapped[str] = mapped_column(String(10), default="")  # "" to be judged | approved | rejected
    reject_reason: Mapped[str] = mapped_column(String(200), default="")
    remarks: Mapped[str] = mapped_column(Text, default="")
    source: Mapped[str] = mapped_column(String(10), default="user")  # user | invoice | ai
    facts: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # R-FOOD-01: read at Open Food Facts
    facts_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)  # last asked, found or not
    photo: Mapped[str] = mapped_column(String(64), default="")  # R-PHOTO-05: file name; "" = the one of the facts
    # R-CLEAN-01: what the AI proposes: changes (field -> new value) and reason; {} = nothing.
    review: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)  # None = to be read (again)
    checks: Mapped[int] = mapped_column(Integer, default=0)  # R-CLEAN-02: reviews passed since the card last changed
    group_id: Mapped[int | None] = mapped_column(ForeignKey("product_groups.id", ondelete="SET NULL"), nullable=True)
    grouped: Mapped[bool] = mapped_column(default=False)  # asked to the AI, or said by the user: not asked again
    alone: Mapped[bool] = mapped_column(default=False)  # R-LAST-07: out of its group, never replaced without asking
    every: Mapped[int | None] = mapped_column(Integer, nullable=True)  # like the one of the group, when it counts alone
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    group: Mapped[ProductGroup | None] = relationship()
    offers: Mapped[list[ProductOffer]] = relationship(
        back_populates="product", cascade="all, delete-orphan", order_by="ProductOffer.id"
    )


class ProductOffer(Base):
    """R-PROD-02: a product at a store: its page there, and its prices, dated."""

    __tablename__ = "product_offers"
    __table_args__ = (UniqueConstraint("product_id", "store_id"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    store_id: Mapped[str] = mapped_column(String(40))
    ref: Mapped[str] = mapped_column(String(80), default="")  # identifier at the store, when it is not the barcode
    url: Mapped[str] = mapped_column(String(1000), default="")
    product: Mapped[Product] = relationship(back_populates="offers")
    prices: Mapped[list[ProductPrice]] = relationship(
        back_populates="offer", cascade="all, delete-orphan", order_by="ProductPrice.day, ProductPrice.id"
    )


class ProductPrice(Base):
    __tablename__ = "product_prices"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    offer_id: Mapped[int] = mapped_column(ForeignKey("product_offers.id", ondelete="CASCADE"), index=True)
    day: Mapped[date] = mapped_column(Date)
    price: Mapped[float] = mapped_column(Float)
    source: Mapped[str] = mapped_column(String(10))  # invoice | user | page
    bought: Mapped[int] = mapped_column(Integer, default=0)  # packs on the invoice
    grams: Mapped[float | None] = mapped_column(Float, nullable=True, default=None)  # R-SPEND-02: weighed product
    invoice_id: Mapped[int | None] = mapped_column(ForeignKey("invoices.id", ondelete="CASCADE"), nullable=True)
    offer: Mapped[ProductOffer] = relationship(back_populates="prices")


class StoreInvoice(Base):
    """R-INV-01: an invoice already read. The file, which holds a name and an address, is not kept."""

    __tablename__ = "invoices"
    __table_args__ = (UniqueConstraint("store_id", "number"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    store_id: Mapped[str] = mapped_column(String(40))
    number: Mapped[str] = mapped_column(String(40))
    day: Mapped[date] = mapped_column(Date)
    paid: Mapped[float] = mapped_column(Float)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class InvoiceRetrieval(Base):
    """R-INV-03: one time the invoices were fetched from the store or given as files, and what came of it."""

    __tablename__ = "invoice_retrievals"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    source: Mapped[str] = mapped_column(String(10))  # extension | file
    store_id: Mapped[str] = mapped_column(String(40))
    added: Mapped[int] = mapped_column(Integer, default=0)
    known: Mapped[int] = mapped_column(Integer, default=0)
    refused: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)  # invoices.Refusal


class IngredientInfo(Base):
    """R-LINK-01: what an ingredient is once bought. name_key: ingredients.key()."""

    __tablename__ = "ingredient_infos"
    name_key: Mapped[str] = mapped_column(String(160), primary_key=True)
    ignored: Mapped[bool] = mapped_column(default=False)  # never bought (tap water)
    weights: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # R-PACK-01: unit -> grams
    looked_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)  # by the AI
    lasting: Mapped[bool | None] = mapped_column(nullable=True, default=None)  # R-LAST-01: None = by its aisle


class StockAnswer(Base):
    """R-LAST-03: « Is there any left? », answered for an ingredient of the list of a week."""

    __tablename__ = "stock_answers"
    __table_args__ = (UniqueConstraint("week_id", "name_key"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    week_id: Mapped[int] = mapped_column(ForeignKey("weeks.id", ondelete="CASCADE"))
    name_key: Mapped[str] = mapped_column(String(160), index=True)
    left: Mapped[bool] = mapped_column()


class ProductLink(Base):
    """R-LINK-01: a product that serves as an ingredient; the first of the list is the preferred one."""

    __tablename__ = "product_links"
    __table_args__ = (UniqueConstraint("name_key", "product_id"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name_key: Mapped[str] = mapped_column(String(160), index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    chosen_by: Mapped[str] = mapped_column(String(4))  # user | ai


class ProductAudit(Base):
    """R-AUDIT-01: a product read by the AI, with better ones when there are."""

    __tablename__ = "product_audits"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    verdict: Mapped[str] = mapped_column(String(8))  # keep | replace
    summary: Mapped[str] = mapped_column(Text, default="")
    points: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)  # R-COMPO-01: good or not, text
    candidates: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)  # the advised one first
    decision: Mapped[str] = mapped_column(String(8), default="")  # "" | kept | replaced
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    product: Mapped[Product] = relationship()


class ProductCheck(Base):
    """R-CLEAN-02: a review of the card of a product, and what it was based on."""

    __tablename__ = "product_checks"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    result: Mapped[str] = mapped_column(String(8))  # ok | changes | doubt
    reason: Mapped[str] = mapped_column(Text, default="")
    changes: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    sources: Mapped[list[str]] = mapped_column(JSON, default=list)  # addresses of the pages that prove it
    decision: Mapped[str] = mapped_column(String(8), default="")  # "" | accepted | refused


class ProductRun(Base):
    __tablename__ = "product_runs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(8))  # link | audit | review
    auto: Mapped[bool] = mapped_column(default=False)  # started by the night, not by the user
    status: Mapped[str] = mapped_column(String(10), default="running")  # running | done | failed | cancelled
    total: Mapped[int] = mapped_column(Integer, default=0)
    done: Mapped[int] = mapped_column(Integer, default=0)
    found: Mapped[int] = mapped_column(Integer, default=0)
    current: Mapped[str] = mapped_column(String(200), default="")
    note: Mapped[str] = mapped_column(String(20), default="")  # food_busy: Open Food Facts asked to wait
    error: Mapped[str] = mapped_column(Text, default="")
    cancel_requested: Mapped[bool] = mapped_column(default=False)
    started_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class PushSubscription(Base):
    """R-PUSH-01: a device that turned notifications on (Web Push subscription of its browser)."""

    __tablename__ = "push_subscriptions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    endpoint: Mapped[str] = mapped_column(String(1000), unique=True)
    p256dh: Mapped[str] = mapped_column(String(200))
    auth: Mapped[str] = mapped_column(String(100))
    origin: Mapped[str] = mapped_column(String(300))  # address of this Itadaki, VAPID « sub » claim
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
