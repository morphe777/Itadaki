"""R-WEEK-11: « Clear the menu »: a clean sheet."""

from __future__ import annotations

from datetime import timedelta

from itadaki.models import EngineRun, Proposal, Week
from tests.test_remarks import DINNERS, Table, dish


def test_R_WEEK_11_every_dish_leaves_and_the_settings_stay(client, app):
    t = Table(client, {**DINNERS, "sun-dinner": {"fixed": "Pizza"}})
    first, second = dish(client, "Carbonara", "Pâtes"), dish(client, "Curry", "Riz")
    t.put(0, first)
    client.post(f"{t.url}/proposals", json={"recipe_id": second["id"]})  # selected, to place
    client.patch(f"{t.url}/slots/{t.slots[1]['id']}", json={"off_track": "Restaurant"})
    client.patch(f"{t.url}/slots/{t.slots[2]['id']}", json={"guests": 7, "leftovers": 2})
    with app.state.db.sessions() as db, db.begin():
        for status in ("proposed", "rejected"):
            db.add(Proposal(week_id=t.id, kind="recipe", recipe_id=second["id"], source="known", status=status))
        db.get(Week, t.id).engine_remarks = [{"position": None, "text": "Menu", "short": "", "by": "ai", "dish": ""}]
    w = client.post(f"{t.url}/clear").json()
    assert w["removed"] == 4
    assert not any(s["proposal_id"] or s["off_track"] for s in w["slots"])
    assert [p["status"] for p in w["proposals"]] == ["rejected"]
    assert w["engine_remarks"] == []
    by_id = {s["id"]: s for s in w["slots"]}
    assert by_id[t.slots[2]["id"]]["guests"] == 7 and by_id[t.slots[2]["id"]]["leftovers"] == 2
    assert by_id[t.slots[3]["id"]]["fixed"] == "Pizza"
    assert {s["id"] for s in w["slots"] if s["covered"]} == {s["id"] for s in t.slots}
    assert client.get(f"/api/recipes/{first['id']}").status_code == 200
    assert client.post(f"{t.url}/clear").json()["removed"] == 0


def test_R_WEEK_11_a_meal_already_eaten_stays(client, app):
    t = Table(client, DINNERS)
    for n, name in enumerate(["Carbonara", "Curry", "Omelette"]):
        t.put(n, dish(client, name, "Riz"))
    later = app.state.clock() + timedelta(days=4)  # Friday: Thursday is over, Friday is rated
    app.state.clock = lambda: later
    assert client.put(f"{t.url}/slots/{t.slots[1]['id']}/rating", json={"rating": "again"}).status_code == 200
    w = client.post(f"{t.url}/clear").json()
    names = {p["id"]: p["label"] for p in w["proposals"]}
    assert [names[s["proposal_id"]] for s in w["slots"] if s["proposal_id"]] == ["Carbonara", "Curry"]
    assert w["removed"] == 1


def test_R_WEEK_11_refused_while_the_engine_works(client, app):
    t = Table(client, DINNERS)
    t.put(0, dish(client, "Carbonara", "Pâtes"))
    with app.state.db.sessions() as db, db.begin():
        db.add(EngineRun(week_id=t.id, status="running"))
    assert client.post(f"{t.url}/clear").status_code == 409
    assert any(s["proposal_id"] for s in t.get()["slots"])
