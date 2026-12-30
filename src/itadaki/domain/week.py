"""Week rules: dates, the 14 slots, the counter of meals to find. Days are computed in Europe/Paris."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from itadaki.domain.config import AppConfig, slot_key
from itadaki.domain.season import season_of

PARIS = ZoneInfo("Europe/Paris")
MAX_SLOTS = 14  # two meals a day over 7 days: each slot key (day-meal) appears at most once


def today_paris(now: datetime) -> date:
    return now.astimezone(PARIS).date()


def upcoming_week_start(today: date, start_day: int) -> date:
    """R-WEEK-01: the week to plan is the one that starts today or on the next start day."""
    return today + timedelta(days=(start_day - today.weekday()) % 7)


def align_week_start(day: date, start_day: int) -> date:
    """Start date of the week that contains ``day`` (the start day itself, or the latest before)."""
    return day - timedelta(days=(day.weekday() - start_day) % 7)


DINNER_FROM = 15  # the hour, in Paris, from which the next meal is the dinner


def meal_of(now: datetime) -> str:
    """R-WEEK-12: the meal to come today: lunch, then dinner from 3 pm."""
    return "dinner" if now.astimezone(PARIS).hour >= DINNER_FROM else "lunch"


def week_going_on(now: datetime, start_day: int, start_meal: str) -> date:
    """R-WEEK-12: start date of the week whose meals are being eaten. A week that starts with a dinner takes over only
    then: the lunch of the start day is the last meal of the week before."""
    today = today_paris(now)
    start = align_week_start(today, start_day)
    if start == today and start_meal == "dinner" and meal_of(now) == "lunch":
        return start - timedelta(days=7)
    return start


@dataclass(frozen=True)
class SlotSpec:
    position: int
    day: date
    meal: str
    key: str


def week_slots(start: date, start_meal: str, count: int = MAX_SLOTS) -> list[SlotSpec]:
    """R-WEEK-02: ``count`` consecutive meals (set in Administration, 14 at most), from the start day's start
    meal (Tuesday dinner by default)."""
    first = 1 if start_meal == "dinner" else 0
    out = []
    for i in range(min(count, MAX_SLOTS)):
        offset = first + i
        day = start + timedelta(days=offset // 2)
        meal = "lunch" if offset % 2 == 0 else "dinner"
        out.append(SlotSpec(i, day, meal, slot_key(day.weekday(), meal)))
    return out


@dataclass(frozen=True)
class SlotState:
    covered: bool
    fixed: str
    has_meal: bool  # a proposal or a meal outside tracking is placed


@dataclass(frozen=True)
class Counter:
    covered: int
    fixed: int
    to_find: int
    placed: int


def counter(slots: list[SlotState]) -> Counter:
    """R-WEEK-03: meals to find = covered slots − fixed meals. Placed = covered, non-fixed slots with a meal."""
    covered = [s for s in slots if s.covered]
    fixed = [s for s in covered if s.fixed]
    placed = [s for s in covered if not s.fixed and s.has_meal]
    return Counter(len(covered), len(fixed), len(covered) - len(fixed), len(placed))


def slot_guests(cfg: AppConfig, day: date, meal: str, set_by_hand: int | None) -> int:
    """R-WEEK-05: guests of a slot = the number set by hand, else the people present at this meal (Administration).
    Automatic guests follow the Administration: adding a person updates every slot left on automatic."""
    if set_by_hand is not None:
        return set_by_hand
    return cfg.default_guests(slot_key(day.weekday(), meal))


def initial_slot_values(cfg: AppConfig, spec: SlotSpec) -> dict[str, object]:
    """Values of a new week's slot, pre-filled from the typical week.

    R-WEEK-08: a fixed meal set for some seasons is fixed only on the days of these seasons; else the meal is free."""
    t = cfg.typical(spec.key)
    fixed = t.covered and (not t.fixed_seasons or season_of(spec.day.month) in t.fixed_seasons)
    return {
        "position": spec.position,
        "day": spec.day,
        "meal": spec.meal,
        "covered": t.covered,
        "guests": None,  # R-WEEK-05: automatic
        "fixed": t.fixed if fixed else "",
        "fixed_recipe_id": t.fixed_recipe_id if fixed else None,
        "profile": t.profile,  # R-WEEK-07
        "leftovers": t.leftovers,  # R-LEFT-01
        "lunchboxes": t.lunchboxes if spec.meal == "lunch" else 0,  # R-LEFT-02
    }
