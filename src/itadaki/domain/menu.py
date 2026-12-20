"""Rules of the menu engine (R-MENU-01..05). Deterministic, no AI (D-03).

- R-MENU-01: the engine fills the free meals; fixed, placed, selected and (when one meal is redone) proposed dishes
  are locked: they count in the rules but never change.
- R-MENU-02: share of a menu: discoveries first (N a week), then composed plates (N a week), recipes of the base for
  the rest; when one kind is short, the others take over.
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

from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from datetime import date
from itertools import pairwise, product

from itadaki.domain import plate, season, timing
from itadaki.domain.checker import CheckContext, Dish, forbidden
from itadaki.domain.shopping import normalize_name

TEXT = {
    "fr": {
        "empty": "repas sans plat.",
        "unknown": "plat inconnu ({ref}) : choisir dans la liste.",
        "plate": "l'assiette « {dish} » : il faut 1 protéine, 1 féculent, 1 à {most} légumes différents, 0 ou 1 sauce.",
        "duplicate": "« {dish} » est déjà dans la semaine.",
        "time": "« {dish} » prend {n} min, {max} au plus sur ce repas.",
        "recent": "« {dish} » a été servi il y a peu.",
        "season": "« {dish} » : {names} hors saison.",
        "starch": "« {dish} » : trop souvent le même féculent dans la semaine ({food}).",
        "row": "« {dish} » : même féculent que le repas d'à côté ({food}).",
        "protein": "« {dish} » : trop souvent la même protéine dans la semaine ({food}).",
        "component": "« {dish} » : {food} déjà servi dans la semaine.",
        "want_new": "prendre une découverte sur ce repas.",
        "want_plate": "composer une assiette sur ce repas.",
        "less_new": "trop de découvertes : prendre une recette ou une assiette.",
        "less_plate": "trop d'assiettes composées : prendre une recette.",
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
        "recent": "“{dish}” was served recently.",
        "season": "“{dish}”: {names} out of season.",
        "starch": "“{dish}”: same starch too often in the week ({food}).",
        "row": "“{dish}”: same starch as the meal next to it ({food}).",
        "protein": "“{dish}”: same protein too often in the week ({food}).",
        "component": "“{dish}”: {food} already served in the week.",
        "want_new": "take a discovery on this meal.",
        "want_plate": "compose a plate on this meal.",
        "less_new": "too many discoveries: take a recipe or a plate.",
        "less_plate": "too many composed plates: take a recipe.",
        "replaced": "“{old}” did not fit, replaced by “{new}”.",
        "filled": "dish chosen without the AI: “{new}”.",
        "none": "no possible dish{limit}: to choose by hand.",
        "limit": " within {max} min",
    },
}
# R-MENU-09: the same remark in a few words, for its single line on the week page. The blocking rules have none: a menu
# that breaks one is never given.
SHORT = {
    "fr": {
        "recent": "Servi il y a peu",
        "season": "Hors saison : {names}",
        "starch": "Trop souvent : {food}",
        "row": "Deux fois de suite : {food}",
        "protein": "Trop souvent : {food}",
        "component": "Déjà servi : {food}",
        "want_new": "Il manque une découverte",
        "want_plate": "Il manque une assiette",
        "less_new": "Trop de découvertes",
        "less_plate": "Trop d'assiettes composées",
        "replaced": "Plat remplacé",
        "filled": "Plat choisi sans l'IA",
        "none": "Aucun plat possible",
    },
    "en": {
        "recent": "Served recently",
        "season": "Out of season: {names}",
        "starch": "Too often: {food}",
        "row": "Twice in a row: {food}",
        "protein": "Too often: {food}",
        "component": "Already served: {food}",
        "want_new": "One discovery missing",
        "want_plate": "One plate missing",
        "less_new": "Too many discoveries",
        "less_plate": "Too many composed plates",
        "replaced": "Dish replaced",
        "filled": "Dish chosen without the AI",
        "none": "No possible dish",
    },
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


@dataclass(frozen=True)
class Option:
    """A dish the engine may take: a recipe of the base (known) or a discovery in stock (new)."""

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


@dataclass
class Brief:
    meals: list[Meal]  # to fill, in time order
    options: dict[str, Option]
    pieces: dict[int, Piece]
    locked: list[Locked] = field(default_factory=list)
    rules: Rules = field(default_factory=Rules)
    new_wanted: int = 0
    plates_wanted: int = 0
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


Menu = dict[int, Choice]


def _text(b: Brief, key: str, **kw: object) -> str:
    return TEXT.get(b.language, TEXT["fr"])[key].format(**kw)


def _short(b: Brief, key: str, **kw: object) -> str:
    return SHORT.get(b.language, SHORT["fr"])[key].format(**kw)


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
            recent=False,
            dish=Dish(name, names, equipment, None, "validated", ids),
        )
    o = b.options.get(c.ref)
    if o is None:
        return None
    dish = Dish(o.name, list(o.ingredients), list(o.equipment))
    return Served(o.name, o.kind, o.starch, o.protein, o.minutes, o.ingredients, (), o.recent, dish)


# ---------------------------------------------------------------- preparing (R-MENU-02)


def complete_plates(pieces: Iterable[Piece]) -> bool:
    return set(plate.NEEDED) <= {p.category for p in pieces}


def shares(meals: int, new_per_week: int, plates_per_week: int, known: int, new: int, plates: bool) -> tuple[int, int]:
    """R-MENU-02: (discoveries, composed plates) for this many meals; the rest are recipes of the base.
    known, new: dishes available; plates: whether a full plate can be composed."""
    take_new = min(new_per_week, new, meals)
    take_plates = min(plates_per_week, meals - take_new) if plates else 0
    missing = meals - take_new - take_plates - known  # not enough recipes
    if missing > 0:
        more = min(missing, new - take_new)
        take_new += more
        if plates:
            take_plates += missing - more
    return take_new, take_plates


def shortlist(options: list[Option], meals: list[Meal], size: int) -> list[Option]:
    """The dishes shown to the AI, best first: not served recently, described, to make again, in season, served the
    longest ago. Each meal with a time limit keeps a few dishes that fit it, even far in the list."""
    month = meals[0].day.month if meals else 1

    def rank(o: Option) -> tuple[bool, bool, bool, bool, date]:
        stale = bool(season.out_of_season(list(o.ingredients), month))
        return (o.recent, not o.ingredients, not o.again, stale, o.last_served or date.min)

    ranked = sorted(options, key=rank)
    out = ranked[:size]
    for limit in {m.max_minutes for m in meals if m.max_minutes is not None}:
        fitting = [o for o in ranked if o.minutes is not None and o.minutes <= limit][:FITTING]
        out += [o for o in fitting if o not in out]
    return out


# ---------------------------------------------------------------- checking (R-MENU-03, R-MENU-04)


def blocking(b: Brief, menu: Menu) -> list[Remark]:
    """R-MENU-03: the blocking rules, meal by meal."""
    out: list[Remark] = []
    names = {normalize_name(x) for x in [*b.used_names, *(x.name for x in b.locked)]}
    plates = {tuple(sorted(x.component_ids)) for x in b.locked if x.component_ids}

    def add(m: Meal, key: str, **kw: object) -> None:
        out.append(Remark(m.position, _text(b, key, **kw), True))

    for m in b.meals:
        c = menu.get(m.position)
        if c is None:
            add(m, "empty")
            continue
        s = served(b, c)
        if s is None:
            add(m, "unknown", ref=c.ref or list(c.component_ids))
            continue
        twice = len(set(c.component_ids)) != len(c.component_ids)
        if s.kind == "plate" and (twice or not plate.complete([b.pieces[i].category for i in c.component_ids])):
            add(m, "plate", dish=s.name, most=plate.VEGETABLES_MAX)  # R-CHK-06
        out += [Remark(m.position, text, True) for text in forbidden(s.dish, b.check, b.language)]
        key = normalize_name(s.name)
        if key in names or (s.component_ids and s.component_ids in plates):  # R-CHK-03
            add(m, "duplicate", dish=s.name)
        names.add(key)
        if s.component_ids:
            plates.add(s.component_ids)
        if not timing.fits(s.minutes, m.max_minutes):  # R-PLACE-02
            add(m, "time", dish=s.name, n=s.minutes, max=m.max_minutes)
    return out


def wishes(b: Brief, menu: Menu) -> list[Remark]:
    """R-MENU-04: the wished rules. Every remark names a meal the engine may change."""
    out: list[Remark] = []
    dishes = {m.position: s for m in b.meals if (c := menu.get(m.position)) and (s := served(b, c))}

    def add(position: int, key: str, **kw: object) -> None:
        out.append(Remark(position, _text(b, key, **kw), short=_short(b, key, **kw)))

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
        line = {x.position: x.starch for x in b.locked} | {p: s.starch for p, s in dishes.items()}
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

    return out + _share_remarks(b, dishes)


def _share_remarks(b: Brief, dishes: dict[int, Served]) -> list[Remark]:
    """R-MENU-02: too few or too many discoveries or plates, on the last meals concerned."""
    by_kind = {k: [p for p, s in dishes.items() if s.kind == k] for k in ("known", "new", "plate")}
    out: list[Remark] = []
    extra_new, extra_plates = len(by_kind["new"]) - b.new_wanted, len(by_kind["plate"]) - b.plates_wanted
    if len(b.meals) < 2:
        return []  # one meal: any kind will do
    if extra_new > 0:
        out += [Remark(p, _text(b, "less_new"), short=_short(b, "less_new")) for p in by_kind["new"][-extra_new:]]
    if extra_plates > 0:
        out += [
            Remark(p, _text(b, "less_plate"), short=_short(b, "less_plate")) for p in by_kind["plate"][-extra_plates:]
        ]
    spare = list(by_kind["known"])
    for wanted, key in ((-extra_new, "want_new"), (-extra_plates, "want_plate")):
        for _ in range(max(wanted, 0)):
            if spare:
                out.append(Remark(spare.pop(), _text(b, key), short=_short(b, key)))
    return out


def review(b: Brief, menu: Menu) -> list[Remark]:
    return blocking(b, menu) + wishes(b, menu)


def score(remarks: list[Remark]) -> tuple[int, int]:
    """The lower the better: blocking rules first."""
    hard = sum(1 for r in remarks if r.blocking)
    return hard, len(remarks) - hard


# ---------------------------------------------------------------- finishing (R-MENU-05)


def _candidates(b: Brief) -> list[Choice]:
    out = [Choice(ref=ref) for ref in b.options]
    by = {c: [p.id for p in b.pieces.values() if p.category == c] for c in plate.NEEDED}
    combos = list(product(*(by[c] for c in plate.NEEDED)))
    return out + [Choice(component_ids=ids) for ids in combos[:: max(1, len(combos) // PLATES_TRIED)]]


def finish(b: Brief, menu: Menu) -> tuple[Menu, list[Remark]]:
    """R-MENU-05: the menu without any broken blocking rule, and what was changed or left empty."""
    final = {m.position: menu[m.position] for m in b.meals if m.position in menu}
    notes: list[Remark] = []
    while True:
        broken = {r.position for r in blocking(b, final)} - {n.position for n in notes if n.by == "empty"}
        meal = next((m for m in b.meals if m.position in broken), None)
        if meal is None:
            return final, [replace(n, by="check") for n in notes]
        old = final.pop(meal.position, None)
        name = getattr(served(b, old) if old else None, "name", "")
        best: tuple[int, Choice] | None = None
        for c in _candidates(b):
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
            notes.append(Remark(meal.position, _text(b, "none", limit=limit), by="empty", short=_short(b, "none")))
            continue
        final[meal.position] = best[1]
        new = served(b, best[1])
        assert new is not None
        key = "replaced" if name else "filled"
        notes.append(Remark(meal.position, _text(b, key, old=name, new=new.name), short=_short(b, key)))
