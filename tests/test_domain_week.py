from datetime import UTC, date, datetime

from itadaki.domain.config import AppConfig, Person, TypicalSlot
from itadaki.domain.week import SlotState, counter, today_paris, upcoming_week_start, week_slots


def test_R_WEEK_01_upcoming_week_starts_next_tuesday_on_monday():
    assert upcoming_week_start(date(2026, 12, 21), 1) == date(2026, 12, 22)


def test_R_WEEK_01_on_the_start_day_the_week_starts_today():
    assert upcoming_week_start(date(2026, 12, 22), 1) == date(2026, 12, 22)


def test_R_WEEK_01_over_the_year_end():
    # Thursday 31-12-2026 → Tuesday 05-01-2027
    assert upcoming_week_start(date(2026, 12, 31), 1) == date(2027, 1, 5)


def test_paris_day_late_in_the_evening_of_a_month_end():
    # 31-01-2027 23:30 UTC is already 01-02 in Paris
    assert today_paris(datetime(2027, 1, 31, 23, 30, tzinfo=UTC)) == date(2027, 2, 1)
    # 31-12-2026 22:59 UTC is still 31-12 in Paris (UTC+1)
    assert today_paris(datetime(2026, 12, 31, 22, 59, tzinfo=UTC)) == date(2026, 12, 31)


def test_R_WEEK_02_fourteen_slots_from_tuesday_dinner():
    slots = week_slots(date(2026, 12, 22), "dinner")
    assert len(slots) == 14
    assert (slots[0].day, slots[0].meal, slots[0].key) == (date(2026, 12, 22), "dinner", "tue-dinner")
    assert (slots[1].day, slots[1].meal) == (date(2026, 12, 23), "lunch")
    assert (slots[13].day, slots[13].meal) == (date(2026, 12, 29), "lunch")


def test_R_WEEK_02_from_lunch():
    slots = week_slots(date(2026, 12, 21), "lunch")
    assert (slots[0].meal, slots[13].day, slots[13].meal) == ("lunch", date(2026, 12, 27), "dinner")


def test_R_WEEK_03_counter_to_find_is_covered_minus_fixed():
    states = (
        [SlotState(True, "", False)] * 10 + [SlotState(True, "Raviolis", False)] * 2 + [SlotState(False, "", False)] * 2
    )
    c = counter(states)
    assert (c.covered, c.fixed, c.to_find, c.placed) == (12, 2, 10, 0)


def test_R_WEEK_03_placed_ignores_fixed_and_uncovered():
    states = [
        SlotState(True, "", True),
        SlotState(True, "X", True),
        SlotState(False, "", True),
        SlotState(True, "", False),
    ]
    assert counter(states).placed == 1


def test_R_CFG_01_default_guests_follow_presence():
    cfg = AppConfig(
        people=[
            Person(name="A"),
            Person(name="B", presence=["fri-dinner", "sat-lunch"]),
        ]
    )
    assert cfg.default_guests("fri-dinner") == 2
    assert cfg.default_guests("mon-lunch") == 1


def test_typical_week_is_always_complete_and_ordered():
    cfg = AppConfig(typical_week=[TypicalSlot(key="wed-lunch", fixed="Raviolis")])
    assert len(cfg.typical_week) == 14
    assert cfg.typical("wed-lunch").fixed == "Raviolis"


def test_excluded_terms_merge_allergies_and_dislikes():
    cfg = AppConfig(allergies=["arachide"], people=[Person(name="A", dislikes=["fromage", " "])])
    assert cfg.excluded_terms() == ["arachide", "fromage"]


def test_R_WEEK_02_slot_count_from_administration():
    slots = week_slots(date(2026, 12, 22), "dinner", 13)
    assert len(slots) == 13
    assert (slots[-1].day, slots[-1].meal) == (date(2026, 12, 28), "dinner")
    assert len(week_slots(date(2026, 12, 22), "dinner", 30)) == 14  # never more than one slot per day and meal
