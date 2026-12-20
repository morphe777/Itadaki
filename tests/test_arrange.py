"""R-PLACE-06: the same dishes on better days, without AI."""

from __future__ import annotations

import random
import time
from datetime import timedelta
from itertools import permutations

from itadaki.domain import menu
from itadaki.domain.arrange import arrange
from tests.test_engine import MONDAY, brief, known, new
from tests.test_remarks import DINNERS, Table, dish


def cost(b, chosen, source):
    hard, soft = menu.score(menu.by_hand(b, {p: chosen[q] for p, q in source.items()}))
    return hard, soft


def week(count, seed):
    r = random.Random(seed)
    foods, efforts = ["pasta", "rice", "potato", "bread", ""], ["simple", "normal", "elaborate", ""]
    options = [
        (new if r.random() < 0.2 else known)(
            n, f"Plat {n}", starch=r.choice(foods), minutes=r.choice([15, 30, 60, 120, None]), effort=r.choice(efforts)
        )
        for n in range(count)
    ]
    meals = [
        menu.Meal(n, MONDAY + timedelta(days=n // 2), f"repas {n}", r.choice([None, 20, 40]), r.choice(efforts[:3]))
        for n in range(count)
    ]
    return brief(meals=meals, options=options), {n: menu.Choice(o.ref) for n, o in enumerate(options)}


def test_R_PLACE_06_as_good_as_trying_everything():
    for seed in range(12):
        b, chosen = week(5, seed)
        positions = list(chosen)
        found = arrange(b, chosen, positions, dict.fromkeys(positions, ""))
        assert sorted(found.values()) == positions  # every dish is still there, once
        best = min(cost(b, chosen, dict(zip(positions, p, strict=True))) for p in permutations(positions))
        assert cost(b, chosen, found) == best


def test_R_PLACE_06_a_whole_week_is_quick():
    b, chosen = week(14, 3)
    started = time.perf_counter()
    found = arrange(b, chosen, list(chosen), dict.fromkeys(chosen, ""))
    assert time.perf_counter() - started < 5
    assert cost(b, chosen, found) < cost(b, chosen, {p: p for p in chosen})


def test_R_PLACE_06_nothing_moves_without_a_reason_and_kinds_are_kept():
    options = [known(n, f"P{n}", starch=s) for n, s in enumerate(["pasta", "pasta", "rice", "potato"])]
    meals = [menu.Meal(n, MONDAY + timedelta(days=n), f"repas {n}") for n in range(4)]
    b, chosen = brief(meals=meals, options=options), {n: menu.Choice(f"r{n}") for n in range(4)}
    # Pasta twice in a row: exchanging 1 with 2 or 3, or 0 with 3, would do; 2 is a sport meal, it keeps its dish.
    found = arrange(b, chosen, [0, 1, 2, 3], {0: "", 1: "", 2: "sport", 3: ""})
    assert found[2] == 2 and sum(p != q for p, q in found.items()) == 2
    assert cost(b, chosen, found) == (0, 0)
    good = {0: chosen[0], 1: chosen[2], 2: chosen[1], 3: chosen[3]}
    assert arrange(b, good, [0, 1, 2, 3], dict.fromkeys(range(4), "")) == {0: 0, 1: 1, 2: 2, 3: 3}


def on_meals(w):
    names = {p["id"]: p["label"] for p in w["proposals"]}
    return [names[s["proposal_id"]] for s in w["slots"] if s["proposal_id"]]


def test_R_PLACE_06_the_long_dish_goes_to_the_quiet_evening_and_back(client, box):
    t = Table(client, {"thu-dinner": {"max_minutes": 20}, "fri-dinner": {}, "sat-dinner": {}})
    t.put(0, dish(client, "Gratin", "Courgette", prep_minutes=60))
    t.put(1, dish(client, "Omelette", "Œuf", prep_minutes=10))
    w = client.post(f"{t.url}/arrange", json={}).json()
    assert on_meals(w) == ["Omelette", "Gratin"] and w["moved"] == 2
    assert w["remarks"]["after"] < w["remarks"]["before"]
    assert not any(s["proposal_id"] for s in w["slots"] if s["position"] == t.slots[2]["position"])  # still free
    assert client.post(f"{t.url}/arrange", json={}).json()["moved"] == 0
    back = client.post(f"{t.url}/arrange", json={"meals": w["before"]}).json()
    assert on_meals(back) == ["Gratin", "Omelette"]
    assert box.llm.calls == []
    t.move(1, None)
    assert client.post(f"{t.url}/arrange", json={"meals": w["before"]}).status_code == 409  # the menu changed


def test_R_PLACE_06_a_proposal_stays_a_proposal(client, app):
    t = Table(client, {"thu-dinner": {"max_minutes": 20}, "fri-dinner": {}})
    quick = dish(client, "Omelette", "Œuf", prep_minutes=10)
    t.put(0, dish(client, "Gratin", "Courgette", prep_minutes=60))
    from itadaki.models import Proposal

    thu, fri = (s["position"] for s in t.slots)
    with app.state.db.sessions() as db, db.begin():  # on Friday, and one behind the dish placed on Thursday
        for position in (fri, thu):
            db.add(
                Proposal(week_id=t.id, kind="recipe", recipe_id=quick["id"], source="known", planned_position=position)
            )
    w = client.post(f"{t.url}/arrange", json={}).json()
    by_position = {s["position"]: s["proposal_id"] for s in w["slots"]}
    names = {p["id"]: p["label"] for p in w["proposals"]}
    assert by_position[thu] is None and names[by_position[fri]] == "Gratin"
    planned = [p["planned_position"] for p in w["proposals"] if p["status"] == "proposed" and not p["bonus"]]
    assert sorted(planned) == [thu, fri]  # one seen on Thursday, the other still behind the placed dish


def test_R_PLACE_06_a_meal_already_eaten_stays(client, app):
    t = Table(client, DINNERS)
    t.put(0, dish(client, "Carbonara", "Pâtes"))
    t.put(1, dish(client, "Bolognaise", "Pâtes"))
    t.put(2, dish(client, "Curry", "Riz"))
    later = app.state.clock() + timedelta(days=4)  # Friday: Thursday is over
    app.state.clock = lambda: later
    w = client.post(f"{t.url}/arrange", json={}).json()
    assert on_meals(w) == ["Carbonara", "Curry", "Bolognaise"]
