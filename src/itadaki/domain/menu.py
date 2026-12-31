"""Rules of the menu engine (R-MENU-01..05). Deterministic, no AI (D-03).

- R-MENU-01: the engine fills the free meals; fixed, placed, selected and (when one meal is redone) proposed dishes
  are locked: they count in the rules but never change.
- R-MENU-02: what is known comes first: rated recipes and known plates. At most N discoveries and N new plates a week,
  more only when what is known is not enough. The share of the plates in the menu is a percentage, or left to the AI.
- R-MENU-03: blocking rules: allergies and dislikes, equipment, failed dish, duplicate, time of the meal, structure
  of a plate. A menu with one of them is never given.
- R-MENU-04: wished rules, each adjustable in Administration (0 or off = no rule): same starch and same protein at
  most N times a week, no starch twice in a row, vegetables in season, nothing served in the last N weeks, the same
  protein or vegetable component at most N times a week, the shares above. They guide, they never block.
- R-MENU-05: at the end, a dish that breaks a blocking rule is replaced by an allowed one; when there is none, the
  meal stays empty and says why.
- R-MENU-09: a remark has a short form (a few words, one line on the week page) and its full text.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from datetime import date
from itertools import pairwise, product

from itadaki.domain import plate, season, timing
from itadaki.domain.checker import CheckContext, Dish, forbidden, reasons
from itadaki.domain.shopping import normalize_name

TEXT = {
    "fr": {
        "empty": "repas sans plat.",
        "unknown": "plat inconnu ({ref}) : choisir dans la liste.",
        "plate": "l'assiette « {dish} » : il faut 1 protéine, 1 féculent, 1 à {most} légumes différents, 0 ou 1 sauce.",
        "duplicate": "« {dish} » est déjà dans la semaine.",
        "time": "« {dish} » prend {n} min, {max} au plus sur ce repas.",
        "time_unknown": "« {dish} » : temps inconnu, {max} min au plus sur ce repas.",
        "effort": "« {dish} » demande trop de travail pour ce repas.",
        "busy": "« {dish} » irait mieux sur un repas où il y a le temps de cuisiner.",
        "quiet": "il y a le temps de cuisiner : prendre un plat élaboré ou une découverte.",
        "recent": "« {dish} » a été servi il y a peu.",
        "season": "« {dish} » : {names} hors saison.",
        "starch": "« {dish} » : trop souvent le même féculent dans la semaine ({food}).",
        "row": "« {dish} » : même féculent que le repas d'à côté ({food}).",
        "protein": "« {dish} » : trop souvent la même protéine dans la semaine ({food}).",
        "component": "« {dish} » : {food} déjà servi dans la semaine.",
        "want_plate": "composer une assiette sur ce repas.",
        "less_new": "trop de découvertes : prendre une recette ou une assiette.",
        "less_plate": "trop d'assiettes composées : prendre une recette.",
        "less_new_plate": "trop d'assiettes nouvelles : prendre une assiette connue ou une recette.",
        "replaced": "« {old} » ne convenait pas, remplacé par « {new} ».",
        "filled": "plat choisi sans l'IA : « {new} ».",
        "none": "aucun plat possible{limit} : à choisir à la main.",
        "limit": " en {max} min",
    },
    "en": {
        "empty": "meal without a dish.",
        "unknown": "unknown dish ({ref}): choose in the list.",
        "plate": "the plate “{dish}” needs a protein, a starch, 1 to {most} different vegetables, one sauce at most.",
        "duplicate": "“{dish}” is already in the week.",
        "time": "“{dish}” takes {n} min, {max} at most on this meal.",
        "time_unknown": "“{dish}”: unknown time, {max} min at most on this meal.",
        "effort": "“{dish}” is too much work for this meal.",
        "busy": "“{dish}” would be better on a meal with time to cook.",
        "quiet": "there is time to cook: take an elaborate dish or a discovery.",
        "recent": "“{dish}” was served recently.",
        "season": "“{dish}”: {names} out of season.",
        "starch": "“{dish}”: same starch too often in the week ({food}).",
        "row": "“{dish}”: same starch as the meal next to it ({food}).",
        "protein": "“{dish}”: same protein too often in the week ({food}).",
        "component": "“{dish}”: {food} already served in the week.",
        "want_plate": "compose a plate on this meal.",
        "less_new": "too many discoveries: take a recipe or a plate.",
        "less_plate": "too many composed plates: take a recipe.",
        "less_new_plate": "too many new plates: take a known plate or a recipe.",
        "replaced": "“{old}” did not fit, replaced by “{new}”.",
        "filled": "dish chosen without the AI: “{new}”.",
        "none": "no possible dish{limit}: to choose by hand.",
        "limit": " within {max} min",
    },
}
# R-MENU-09: the same remark in a few words, for its single line on the week page. The blocking rules without one
# are never shown: they only concern a menu being made.
SHORT = {
    "fr": {
        "forbidden": "Plat à éviter",
        "duplicate": "En double",
        "time": "Trop long",
        "effort": "Trop de travail",
        "row": "Même féculent deux fois de suite",
        "starch": "Trop souvent le même féculent",
        "protein": "Trop souvent la même protéine",
        "component": "Déjà servi dans la semaine",
        "busy": "Mieux un soir tranquille",
        "quiet": "Le temps de cuisiner",
        "season": "Hors saison",
        "recent": "Servi il y a peu",
        "want_plate": "Il manque une assiette",
        "less_new": "Trop de découvertes",
        "less_plate": "Trop d'assiettes composées",
        "less_new_plate": "Trop d'assiettes nouvelles",
        "replaced": "Plat remplacé",
        "filled": "Plat choisi sans l'IA",
        "none": "Aucun plat possible",
    },
    "en": {
        "forbidden": "Dish to avoid",
        "duplicate": "Twice in the week",
        "time": "Too long",
        "effort": "Too much work",
        "row": "Same starch twice in a row",
        "starch": "Same starch too often",
        "protein": "Same protein too often",
        "component": "Already served in the week",
        "busy": "Better on a quiet day",
        "quiet": "Time to cook",
        "season": "Out of season",
        "recent": "Served recently",
        "want_plate": "One plate missing",
        "less_new": "Too many discoveries",
        "less_plate": "Too many composed plates",
        "less_new_plate": "Too many new plates",
        "replaced": "Dish replaced",
        "filled": "Dish chosen without the AI",
        "none": "No possible dish",
    },
}
# R-MENU-09: the same remark on the week page, next to its day and under its short form: neither the meal nor the dish
# (pointed at, the remark lights up its meal), and what matters most between ** **.
DETAIL = {
    "fr": {
        "excluded": "contient **{term}**, exclu (allergie ou goût).",
        "equipment": "demande **{item}**, absent des équipements.",
        "failed": "plat noté **Plus jamais**.",
        "duplicate": "ce plat est servi **deux fois** dans la semaine.",
        "time": "**{n} min**, pour {max} min au plus.",
        "effort": "plat **{effort}**, pour un repas {most} au plus.",
        "busy": "à mettre un jour où il y a **le temps de cuisiner**.",
        "quiet": "l'occasion d'un plat **élaboré** ou d'une **découverte**.",
        "recent": "au menu des **dernières semaines**.",
        "season": "**{names}**.",
        "starch": "**{food}**, plus souvent que voulu dans la semaine.",
        "row": "**{food}**, comme au repas d'à côté.",
        "protein": "**{food}**, plus souvent que voulu dans la semaine.",
        "component": "**{food}**, déjà dans une autre assiette.",
        "replaced": "**{old}** ne convenait pas.",
        "filled": "l'IA n'avait **rien de valable** pour ce repas.",
        "none": "**à choisir à la main**{limit}.",
        "limit": " ({max} min au plus)",
    },
    "en": {
        "excluded": "contains **{term}**, excluded (allergy or dislike).",
        "equipment": "needs **{item}**, not in the equipment list.",
        "failed": "a dish rated **Never again**.",
        "duplicate": "this dish is served **twice** in the week.",
        "time": "**{n} min**, for {max} min at most.",
        "effort": "**{effort}** dish, for a meal {most} at most.",
        "busy": "better on a day with **time to cook**.",
        "quiet": "a chance for an **elaborate** dish or a **discovery**.",
        "recent": "on the menu in the **last weeks**.",
        "season": "**{names}**.",
        "starch": "**{food}**, more often than wished in the week.",
        "row": "**{food}**, like the meal next to it.",
        "protein": "**{food}**, more often than wished in the week.",
        "component": "**{food}**, already in another plate.",
        "replaced": "**{old}** did not fit.",
        "filled": "the AI had **nothing suitable** for this meal.",
        "none": "**to choose by hand**{limit}.",
        "limit": " ({max} min at most)",
    },
}
EFFORTS = {
    "fr": {"simple": "simple", "normal": "normal", "elaborate": "élaboré"},
    "en": {"simple": "simple", "normal": "normal", "elaborate": "elaborate"},
}
FOODS = {
    "fr": {
        "rice": "riz",
        "pasta": "pâtes",
        "noodles": "nouilles",
        "potato": "pommes de terre",
        "bread": "pain",
        "semolina": "semoule",
        "grain": "céréales",
        "pulses": "légumes secs",
        "beef": "bœuf",
        "pork": "porc",
        "poultry": "volaille",
        "lamb": "agneau",
        "fish": "poisson",
        "seafood": "fruits de mer",
        "egg": "œuf",
        "cheese": "fromage",
        "tofu": "tofu",
    }
}
FITTING = 5  # dishes of the list kept for each meal with a time limit
PLATES_TRIED = 60  # combinations tried when a meal has to be filled without the AI


@dataclass(frozen=True)
class Rules:
    """R-MENU-04, from Administration."""

    starch_per_week: int = 3
    protein_per_week: int = 2
    component_per_week: int = 1
    no_starch_in_a_row: bool = True
    in_season: bool = True


@dataclass(frozen=True)
class Meal:
    position: int
    day: date
    label: str  # « jeudi 24 soir »
    max_minutes: int | None = None
    max_effort: str = "elaborate"

    @property
    def quiet(self) -> bool:
        """R-MENU-10"""
        return timing.quiet(self.max_minutes, self.max_effort)


@dataclass(frozen=True)
class Option:
    """A dish the engine may take: a rated recipe (known) or a recipe never rated (new)."""

    ref: str
    kind: str  # known | new
    name: str
    ingredients: tuple[str, ...] = ()
    equipment: tuple[str, ...] = ()
    minutes: int | None = None
    starch: str = ""
    protein: str = ""
    recent: bool = False
    again: bool = False  # R-RATE-01: rated « to make again »
    effort: str = ""  # R-EFFORT-01: "" = unknown
    last_served: date | None = None


@dataclass(frozen=True)
class Piece:
    """A component of a plate."""

    id: int
    name: str
    category: str
    ingredients: tuple[str, ...] = ()
    equipment: tuple[str, ...] = ()
    minutes: int | None = None
    starch: str = ""
    protein: str = ""
    year_round: bool = False


@dataclass(frozen=True)
class Locked:
    """A dish that stays (R-MENU-01)."""

    position: int
    name: str
    starch: str = ""
    protein: str = ""
    component_ids: tuple[int, ...] = ()


@dataclass(frozen=True)
class Choice:
    ref: str = ""
    component_ids: tuple[int, ...] = ()
    reason: str = ""


@dataclass(frozen=True)
class Remark:
    position: int | None
    text: str
    blocking: bool = False
    by: str = "check"
    short: str = ""  # R-MENU-09
    detail: str = ""  # R-MENU-09: see DETAIL


@dataclass
class Brief:
    meals: list[Meal]  # to fill, in time order
    options: dict[str, Option]
    pieces: dict[int, Piece]
    locked: list[Locked] = field(default_factory=list)
    rules: Rules = field(default_factory=Rules)
    plates: dict[str, tuple[int, ...]] = field(default_factory=dict)  # R-PLATE-04: known plates, ref -> components
    # R-MENU-02
    new_max: int = 0
    plates_wanted: int | None = None  # None = as many as the AI likes
    new_plates_max: int = 0
    recent_plates: set[tuple[int, ...]] = field(default_factory=set)  # served recently
    check: CheckContext = field(default_factory=lambda: CheckContext([], []))
    used_names: list[str] = field(default_factory=list)  # selected dishes without a meal yet
    language: str = "fr"


@dataclass(frozen=True)
class Served:
    name: str
    kind: str
    starch: str
    protein: str
    minutes: int | None
    fresh: tuple[str, ...]  # ingredients that may have a season
    component_ids: tuple[int, ...]
    recent: bool
    dish: Dish
    effort: str = ""
    known_plate: bool = False


Menu = dict[int, Choice]


def _text(b: Brief, key: str, **kw: object) -> str:
    return TEXT.get(b.language, TEXT["fr"])[key].format(**kw)


def _short(b: Brief, key: str) -> str:
    return SHORT.get(b.language, SHORT["fr"])[key]


def _detail(b: Brief, key: str, **kw: object) -> str:
    text = DETAIL.get(b.language, DETAIL["fr"]).get(key, "").format(**kw)
    return re.sub(r"\w", lambda m: m[0].upper(), text, count=1)


def _effort(b: Brief, effort: str) -> str:
    return EFFORTS.get(b.language, EFFORTS["fr"]).get(effort, effort)


def _food(b: Brief, food: str) -> str:
    return FOODS.get(b.language, {}).get(food, food)


def served(b: Brief, c: Choice) -> Served | None:
    """What a choice puts on the table; None when it points to nothing."""
    if c.component_ids:
        pieces = [b.pieces[i] for i in c.component_ids if i in b.pieces]
        if len(pieces) != len(c.component_ids):
            return None
        name = " + ".join(p.name for p in pieces)
        ids = tuple(sorted(c.component_ids))
        names = [i for p in pieces for i in p.ingredients]
        equipment = sorted({e for p in pieces for e in p.equipment})
        return Served(
            name=name,
            kind="plate",
            starch=next((p.starch for p in pieces if p.category == "starch" and p.starch), ""),
            protein=next((p.protein for p in pieces if p.category == "protein" and p.protein), ""),
            minutes=plate.minutes([p.minutes for p in pieces]),
            fresh=tuple(i for p in pieces if not p.year_round for i in p.ingredients),
            component_ids=ids,
            recent=ids in b.recent_plates,
            dish=Dish(name, names, equipment, None, plate_key=ids),
            effort=timing.PLATE_EFFORT,
            known_plate=ids in {tuple(sorted(x)) for x in b.plates.values()},
        )
    o = b.options.get(c.ref)
    if o is None:
        return None
    dish = Dish(o.name, list(o.ingredients), list(o.equipment))
    return Served(o.name, o.kind, o.starch, o.protein, o.minutes, o.ingredients, (), o.recent, dish, o.effort)


# ---------------------------------------------------------------- preparing (R-MENU-02)


def complete_plates(pieces: Iterable[Piece]) -> bool:
    return set(plate.NEEDED) <= {p.category for p in pieces}


@dataclass(frozen=True)
class Shares:
    """R-MENU-02, for the meals to fill."""

    new_max: int  # discoveries, at most
    plates: int | None  # composed plates wanted; None = as many as the AI likes
    new_plates_max: int  # plates never made before, at most


def shares(
    meals: int, known: int, new: int, new_left: int, plates: int | None, known_plates: int, new_plates_left: int | None
) -> Shares:
    """R-MENU-02. known, new, known_plates: dishes available. new_left, new_plates_left: what the week still allows
    (new_plates_left None = no plate can be composed). plates: plates wanted, None = free."""
    composable = new_plates_left is not None
    if plates is not None:
        plates = min(plates, meals) if composable else min(plates, known_plates, meals)
    new_max = min(new_left, new, meals)
    # Without any known plate, they are all new.
    new_plates = 0 if new_plates_left is None else meals if not known_plates else min(new_plates_left, meals)
    if composable and plates is not None:
        new_plates = max(new_plates, plates - known_plates)
    room = known_plates + new_plates if plates is None else plates
    missing = meals - known - new_max - room  # what is known is not enough
    if missing > 0:
        more = min(missing, new - new_max)
        new_max, missing = new_max + more, missing - more
    if missing > 0 and composable:
        new_plates = min(new_plates + missing, meals)
        plates = None if plates is None else min(plates + missing, meals)
    return Shares(new_max, plates, new_plates)


def shortlist(options: list[Option], meals: list[Meal], size: int) -> list[Option]:
    """The dishes shown to the AI, best first: not served recently, described, to make again, in season, served the
    longest ago. Each meal with a limit (time, effort) keeps a few dishes that fit it, even far in the list."""
    month = meals[0].day.month if meals else 1

    def rank(o: Option) -> tuple[bool, bool, bool, bool, date]:
        stale = bool(season.out_of_season(list(o.ingredients), month))
        return (o.recent, not o.ingredients, not o.again, stale, o.last_served or date.min)

    ranked = sorted(options, key=rank)
    out = ranked[:size]
    for limit, effort in {(m.max_minutes, m.max_effort) for m in meals if not m.quiet}:
        fitting = [o for o in ranked if timing.fits(o.minutes, limit) and timing.effort_fits(o.effort, effort)][
            :FITTING
        ]
        out += [o for o in fitting if o not in out]
    return out


# ---------------------------------------------------------------- checking (R-MENU-03, R-MENU-04)


def blocking(b: Brief, menu: Menu, made_by_hand: bool = False) -> list[Remark]:
    """R-MENU-03: the blocking rules, meal by meal. made_by_hand (R-MENU-11): a menu on the table, where an empty meal,
    a simpler plate or an unknown time is the choice of the family: nothing to say."""
    out: list[Remark] = []
    names = {normalize_name(x) for x in [*b.used_names, *(x.name for x in b.locked)]}
    plates = {tuple(sorted(x.component_ids)) for x in b.locked if x.component_ids}

    def add(m: Meal, key: str, **kw: object) -> None:
        short = _short(b, key) if key in SHORT["fr"] else ""
        out.append(Remark(m.position, _text(b, key, **kw), True, short=short, detail=_detail(b, key, **kw)))

    for m in b.meals:
        c = menu.get(m.position)
        if c is None and made_by_hand:
            continue
        if c is None:
            add(m, "empty")
            continue
        s = served(b, c)
        if s is None and made_by_hand:
            continue
        if s is None:
            add(m, "unknown", ref=c.ref or list(c.component_ids))
            continue
        twice = len(set(c.component_ids)) != len(c.component_ids)
        if (
            not made_by_hand
            and s.kind == "plate"
            and (twice or not plate.complete([b.pieces[i].category for i in c.component_ids]))
        ):
            add(m, "plate", dish=s.name, most=plate.VEGETABLES_MAX)  # R-CHK-06
        avoid = _short(b, "forbidden")
        why = zip(forbidden(s.dish, b.check, b.language), reasons(s.dish, b.check), strict=True)
        out += [Remark(m.position, x, True, short=avoid, detail=_detail(b, k, **kw)) for x, (k, kw) in why]
        key = normalize_name(s.name)
        if key in names or (s.component_ids and s.component_ids in plates):  # R-CHK-03
            add(m, "duplicate", dish=s.name)
        names.add(key)
        if s.component_ids:
            plates.add(s.component_ids)
        if not timing.fits(s.minutes, m.max_minutes) and not (made_by_hand and s.minutes is None):  # R-PLACE-02
            add(m, "time" if s.minutes is not None else "time_unknown", dish=s.name, n=s.minutes, max=m.max_minutes)
        if not timing.effort_fits(s.effort, m.max_effort) and not (made_by_hand and not s.effort):  # R-PLACE-02
            add(m, "effort", dish=s.name, effort=_effort(b, s.effort), most=_effort(b, m.max_effort))
    return out


def _dishes(b: Brief, menu: Menu) -> dict[int, Served]:
    return {m.position: s for m in b.meals if (c := menu.get(m.position)) and (s := served(b, c))}


def wishes(b: Brief, menu: Menu) -> list[Remark]:
    """R-MENU-02, R-MENU-04: the wished rules, and the numbers of discoveries and plates to propose."""
    return variety(b, menu) + _share_remarks(b, _dishes(b, menu))


def by_hand(b: Brief, menu: Menu) -> list[Remark]:
    """R-MENU-11: what the rules say of the menu on the table, whoever chose the dishes."""
    return blocking(b, menu, made_by_hand=True) + variety(b, menu)


def variety(b: Brief, menu: Menu) -> list[Remark]:
    """R-MENU-04, R-MENU-10. Every remark names a meal that may change."""
    out: list[Remark] = []
    dishes = _dishes(b, menu)

    def add(position: int, key: str, **kw: object) -> None:
        out.append(Remark(position, _text(b, key, **kw), short=_short(b, key), detail=_detail(b, key, **kw)))

    for m in b.meals:
        s = dishes.get(m.position)
        if s is None:
            continue
        if s.recent:
            add(m.position, "recent", dish=s.name)
        stale = season.out_of_season(list(s.fresh), m.day.month) if b.rules.in_season else []
        if stale:
            add(m.position, "season", dish=s.name, names=", ".join(stale))

    for attribute, limit in (("starch", b.rules.starch_per_week), ("protein", b.rules.protein_per_week)):
        count = Counter(getattr(x, attribute) for x in b.locked)
        for position, s in dishes.items():
            food = getattr(s, attribute)
            count[food] += 1
            if food and limit and count[food] > limit:
                add(position, attribute, dish=s.name, food=_food(b, food))

    if b.rules.no_starch_in_a_row:
        # A meal still empty breaks the row; a meal not at home is not in the line.
        line = {x.position: x.starch for x in b.locked} | {m.position: "" for m in b.meals}
        line |= {p: s.starch for p, s in dishes.items()}
        order = sorted(line)
        for before, after in pairwise(order):
            if line[before] and line[before] == line[after]:
                position = after if after in dishes else before
                if position in dishes:  # two locked meals: nothing to change
                    add(position, "row", dish=dishes[position].name, food=_food(b, line[before]))

    if b.rules.component_per_week:
        uses = Counter(i for x in b.locked for i in x.component_ids)
        for position, s in dishes.items():
            for i in s.component_ids:
                uses[i] += 1
                if b.pieces[i].category in ("protein", "vegetable") and uses[i] > b.rules.component_per_week:
                    add(position, "component", dish=s.name, food=b.pieces[i].name)

    # R-MENU-10: a dish to take one's time over, on a busy meal, while a quiet meal has an ordinary one.
    def special(s: Served) -> bool:
        return s.kind == "new" or s.effort == "elaborate"

    busy = [m for m in b.meals if not m.quiet and m.position in dishes and special(dishes[m.position])]
    calm = [m for m in b.meals if m.quiet and m.position in dishes and not special(dishes[m.position])]
    for one, other in zip(busy, calm, strict=False):
        add(one.position, "busy", dish=dishes[one.position].name)
        add(other.position, "quiet")

    return out


def _share_remarks(b: Brief, dishes: dict[int, Served]) -> list[Remark]:
    """R-MENU-02: too many discoveries, too many or too few plates, on the last meals concerned."""
    if len(b.meals) < 2:
        return []  # one meal: any kind will do
    by_kind = {k: [p for p, s in dishes.items() if s.kind == k] for k in ("known", "new", "plate")}

    def tell(positions: list[int], count: int, key: str) -> list[Remark]:
        return [Remark(p, _text(b, key), short=_short(b, key)) for p in (positions[-count:] if count > 0 else [])]

    out = tell(by_kind["new"], len(by_kind["new"]) - b.new_max, "less_new")
    if b.plates_wanted is not None:
        extra = len(by_kind["plate"]) - b.plates_wanted
        out += tell(by_kind["plate"], extra, "less_plate") + tell(by_kind["known"], -extra, "want_plate")
    fresh = [p for p in by_kind["plate"] if not dishes[p].known_plate]
    told = {r.position for r in out}
    return out + [r for r in tell(fresh, len(fresh) - b.new_plates_max, "less_new_plate") if r.position not in told]


def review(b: Brief, menu: Menu) -> list[Remark]:
    return blocking(b, menu) + wishes(b, menu)


def score(remarks: list[Remark]) -> tuple[int, int]:
    """The lower the better: blocking rules first."""
    hard = sum(1 for r in remarks if r.blocking)
    return hard, len(remarks) - hard


# ---------------------------------------------------------------- finishing (R-MENU-05)


def candidates(b: Brief, new_plates: bool = True) -> list[Choice]:
    """Every dish that may fill a meal without the AI, what is known first."""
    known = [Choice(ref=o.ref) for o in b.options.values() if o.kind == "known"]
    plates = [Choice(component_ids=ids) for ids in b.plates.values()]
    new = [Choice(ref=o.ref) for o in b.options.values() if o.kind == "new"]
    if not new_plates:
        return known + plates + new
    by = {c: [p.id for p in b.pieces.values() if p.category == c] for c in plate.NEEDED}
    combos = list(product(*(by[c] for c in plate.NEEDED)))
    return known + plates + new + [Choice(component_ids=ids) for ids in combos[:: max(1, len(combos) // PLATES_TRIED)]]


def finish(b: Brief, menu: Menu) -> tuple[Menu, list[Remark]]:
    """R-MENU-05: the menu without any broken blocking rule, and what was changed or left empty."""
    final = {m.position: menu[m.position] for m in b.meals if m.position in menu}
    notes: list[Remark] = []
    while True:
        broken = {r.position for r in blocking(b, final)} - {n.position for n in notes if n.by == "empty"}
        meal = next((m for m in b.meals if m.position in broken), None)
        if meal is None:
            return final, [replace(n, by="finish") for n in notes]
        old = final.pop(meal.position, None)
        name = getattr(served(b, old) if old else None, "name", "")
        best: tuple[int, Choice] | None = None
        for c in candidates(b):
            trial = {**final, meal.position: c}
            now = {r.position for r in blocking(b, trial)}
            if meal.position in now or not now <= broken | {n.position for n in notes if n.by == "empty"}:
                continue  # not allowed here, or it would break another meal
            cost = len(wishes(b, trial))
            if best is None or cost < best[0]:
                best = (cost, c)
                if cost == 0:
                    break
        if best is None:
            limit = _text(b, "limit", max=meal.max_minutes) if meal.max_minutes else ""
            at_most = _detail(b, "limit", max=meal.max_minutes) if meal.max_minutes else ""
            text, detail = _text(b, "none", limit=limit), _detail(b, "none", limit=at_most)
            notes.append(Remark(meal.position, text, by="empty", short=_short(b, "none"), detail=detail))
            continue
        final[meal.position] = best[1]
        new = served(b, best[1])
        assert new is not None
        key = "replaced" if name else "filled"
        text, detail = _text(b, key, old=name, new=new.name), _detail(b, key, old=name)
        notes.append(Remark(meal.position, text, short=_short(b, key), detail=detail))
