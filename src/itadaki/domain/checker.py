"""Constraint checker of the menu engine. Deterministic code, no AI (D-03)."""

from __future__ import annotations

from dataclasses import dataclass, field

from itadaki.domain.shopping import normalize_name


@dataclass(frozen=True)
class Dish:
    """A proposed dish, resolved to what the checker needs."""

    label: str
    ingredients: list[str]
    equipment: list[str]
    recipe_id: int | None = None
    status: str = "to_test"  # validated | to_test | failed
    plate_key: tuple[int, ...] = ()


@dataclass
class CheckContext:
    excluded_terms: list[str]
    equipment: list[str]
    used_labels: list[str] = field(default_factory=list)  # fixed meals and dishes already kept or placed
    used_recipe_ids: list[int] = field(default_factory=list)
    expected_count: int = 0
    failed_plates: list[tuple[int, ...]] = field(default_factory=list)  # R-RATE-01: combinations rated Failed


MESSAGES = {
    "fr": {
        "excluded": "« {dish} » contient « {term} », exclu (allergie ou goût).",
        "equipment": "« {dish} » demande « {item} », absent des équipements.",
        "duplicate": "« {dish} » est en double dans la semaine.",
        "failed": "« {dish} » est une recette ratée : jamais reproposée.",
        "count": "Il faut {expected} plats, le menu en propose {got}.",
    },
    "en": {
        "excluded": "“{dish}” contains “{term}”, excluded (allergy or dislike).",
        "equipment": "“{dish}” needs “{item}”, not in the equipment list.",
        "duplicate": "“{dish}” appears twice in the week.",
        "failed": "“{dish}” is a failed recipe: never proposed again.",
        "count": "{expected} dishes are needed, the menu has {got}.",
    },
}


def check(dishes: list[Dish], ctx: CheckContext, language: str = "fr") -> list[str]:
    """Return the remarks; an empty list means the menu passes (R-CHK-01 to R-CHK-05)."""
    msg = MESSAGES.get(language, MESSAGES["fr"])
    remarks: list[str] = []
    excluded = [(t, normalize_name(t)) for t in ctx.excluded_terms if t.strip()]
    available = {normalize_name(e) for e in ctx.equipment}
    seen_labels = {normalize_name(x) for x in ctx.used_labels}
    seen_ids = set(ctx.used_recipe_ids)
    seen_plates: set[tuple[int, ...]] = set()

    for d in dishes:
        # R-CHK-01: no excluded ingredient (allergies, dislikes), matched inside ingredient names and the dish name.
        haystack = [normalize_name(i) for i in [d.label, *d.ingredients]]
        for term, key in excluded:
            if any(key in h for h in haystack):
                remarks.append(msg["excluded"].format(dish=d.label, term=term))
                break
        # R-CHK-02: every needed equipment is available. An empty equipment list means "not configured": no check.
        for item in d.equipment if available else ():
            if normalize_name(item) not in available:
                remarks.append(msg["equipment"].format(dish=d.label, item=item))
        # R-CHK-03: no duplicate in the week (same recipe, same name or same plate).
        label_key = normalize_name(d.label)
        dup = label_key in seen_labels or (d.recipe_id is not None and d.recipe_id in seen_ids)
        dup = dup or (bool(d.plate_key) and d.plate_key in seen_plates)
        if dup:
            remarks.append(msg["duplicate"].format(dish=d.label))
        seen_labels.add(label_key)
        if d.recipe_id is not None:
            seen_ids.add(d.recipe_id)
        if d.plate_key:
            seen_plates.add(d.plate_key)
        # R-CHK-04: a failed recipe is never proposed again.
        # R-RATE-01: a composed plate rated Failed is never proposed again either.
        if d.status == "failed" or (bool(d.plate_key) and d.plate_key in ctx.failed_plates):
            remarks.append(msg["failed"].format(dish=d.label))

    # R-CHK-05: exact number of dishes.
    if len(dishes) != ctx.expected_count:
        remarks.append(msg["count"].format(expected=ctx.expected_count, got=len(dishes)))
    return remarks
