"""API of the new Week page: select = place, other dish, clear all, base ideas, stop the engine."""

from __future__ import annotations

from datetime import date

from itadaki.domain.ideas import IDEAS_TOTAL, Candidate, pick
from tests.conftest import seed
from tests.test_api import configure, open_week, run_engine


def recipe(client, name, country="", prep=None):
    r = client.post(
        "/api/recipes",
        json={"name": name, "country": country, "prep_minutes": prep, "ingredients": [], "steps": []},
    )
    assert r.status_code == 200, r.text
    return r.json()["id"]


def only_meals(client, limits):
    """Covered meals of the typical week: key -> max minutes."""
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        s["covered"] = s["key"] in limits
        s["fixed"] = ""
        s["max_minutes"] = limits.get(s["key"])
    return cfg["typical_week"]


def test_R_IDEAS_01_order_never_served_first_and_countries_vary():
    cands = [
        Candidate(1, "FR", None),
        Candidate(2, "FR", None),
        Candidate(3, "JP", None),
        Candidate(4, "IT", date(2026, 11, 1)),
        Candidate(5, "KR", date(2026, 10, 1)),
    ]
    assert pick(cands, {"JP"}, 5) == [1, 2, 3, 5, 4]  # FR new, then never served in order; served: oldest first
    assert pick(cands, set(), 2) == [1, 3]  # second pick: a new country before another FR
    assert pick([], set(), 3) == []


def test_R_IDEAS_01_other_ideas_are_completed_from_the_base(client):
    ids = seed(client)
    extra = [recipe(client, f"Base {n}", country) for n, country in enumerate(["JP", "KR", "IT", "MX", "TH", "IN"])]
    configure(client, new_per_week=0, bonus_count=1, typical_week=only_meals(client, {"tue-dinner": None}))
    w = run_engine(client, open_week(client)["id"])
    bonus = [p for p in w["proposals"] if p["bonus"]]
    assert len(bonus) == IDEAS_TOTAL
    base = [p for p in bonus if p["source"] == "base"]
    assert base and all(p["recipe_id"] != ids["Gratin raté"] for p in bonus)  # never a failed recipe
    labels = [p["label"] for p in w["proposals"]]
    assert len(labels) == len(set(labels))  # never twice in the week
    assert {p["recipe_id"] for p in base} <= {*extra, *ids.values()}


def test_R_PLACE_04_select_places_the_dish_at_once(client):
    configure(client, typical_week=only_meals(client, {"tue-dinner": 30, "wed-dinner": None}))
    wid = open_week(client)["id"]
    quick, slow = recipe(client, "Rapide", prep=20), recipe(client, "Lent", prep=90)
    for rid in (quick, slow):
        w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": rid}).json()
    by = {p["label"]: p["id"] for p in w["proposals"]}
    for pid in by.values():
        client.patch(f"/api/weeks/{wid}/proposals/{pid}", json={"status": "proposed"})
    w = client.post(f"/api/weeks/{wid}/proposals/{by['Lent']}/select").json()
    assert w["placed"] is True
    on = {(s["day"], s["meal"]): s["proposal_id"] for s in w["slots"] if s["proposal_id"]}
    assert on == {("2026-12-23", "dinner"): by["Lent"]}  # too long for Tuesday (30 min)
    w = client.post(f"/api/weeks/{wid}/proposals/{by['Rapide']}/select").json()
    assert w["placed"] is True
    third = recipe(client, "Encore", prep=10)
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": third}).json()
    pid = next(p["id"] for p in w["proposals"] if p["label"] == "Encore")
    client.patch(f"/api/weeks/{wid}/proposals/{pid}", json={"status": "proposed"})
    w = client.post(f"/api/weeks/{wid}/proposals/{pid}/select").json()
    assert w["placed"] is False  # no free meal: kept, « to place »
    assert next(p for p in w["proposals"] if p["id"] == pid)["status"] == "kept"


def test_R_PROP_02_other_dish_takes_an_unused_idea_without_ai(client, box):
    seed(client)
    for n in range(3):
        recipe(client, f"Idée {n}")
    configure(client, new_per_week=0, bonus_count=0, typical_week=only_meals(client, {"tue-dinner": None}))
    wid = open_week(client)["id"]
    w = run_engine(client, wid)
    calls = len(box.llm.calls)
    main = next(p for p in w["proposals"] if not p["bonus"])
    w = client.post(f"/api/weeks/{wid}/proposals/{main['id']}/other").json()
    assert len(box.llm.calls) == calls  # no AI call
    assert next(p for p in w["proposals"] if p["id"] == main["id"])["status"] == "rejected"
    new = [p for p in w["proposals"] if not p["bonus"] and p["status"] == "proposed"]
    assert len(new) == 1 and new[0]["planned_position"] == main["planned_position"]
    # no idea left: 409
    for p in w["proposals"]:
        if p["bonus"]:
            client.patch(f"/api/weeks/{wid}/proposals/{p['id']}", json={"status": "rejected"})
    assert client.post(f"/api/weeks/{wid}/proposals/{new[0]['id']}/other").status_code == 409


def test_R_PROP_03_clear_all_keeps_placed_and_rejected_dishes(client):
    seed(client)
    configure(client, new_per_week=0, bonus_count=1, typical_week=only_meals(client, {"tue-dinner": None}))
    wid = open_week(client)["id"]
    w = run_engine(client, wid)
    proposed = [p for p in w["proposals"] if p["status"] == "proposed"]
    client.post(f"/api/weeks/{wid}/proposals/{proposed[0]['id']}/select")
    client.patch(f"/api/weeks/{wid}/proposals/{proposed[1]['id']}", json={"status": "rejected"})
    w = client.delete(f"/api/weeks/{wid}/proposals").json()
    assert w["removed"] == len(proposed) - 2
    assert sorted(p["status"] for p in w["proposals"]) == ["kept", "rejected"]


def test_R_ENG_03_a_run_asked_to_stop_stops_at_its_next_step(app, client, box):
    from itadaki.engine import service as engine

    seed(client)
    wid = open_week(client)["id"]
    assert client.post(f"/api/weeks/{wid}/engine/cancel").status_code == 409  # nothing runs
    sessions = app.state.db.sessions
    run_id = engine.start_run(sessions, wid, None, "")
    assert engine.cancel_run(sessions, wid)
    engine.execute_run(sessions, run_id, None, box.llm)
    w = client.get(f"/api/weeks/{wid}").json()
    assert w["last_run"]["status"] == "cancelled"
    assert w["proposals"] == [] and box.llm.calls == []  # stopped before any AI call


def test_R_PROP_01_a_discovery_dropped_on_a_meal_enters_the_recipes(client):
    """Bug: dropping a discovery straight on a meal marked it kept without creating its recipe."""
    seed(client)
    configure(client, new_per_week=1, bonus_count=0, typical_week=only_meals(client, {"tue-dinner": None}))
    wid = open_week(client)["id"]
    w = run_engine(client, wid)
    new = next(p for p in w["proposals"] if p["source"] == "new")
    slot = next(s for s in w["slots"] if s["covered"])
    w = client.patch(f"/api/weeks/{wid}/slots/{slot['id']}", json={"proposal_id": new["id"]}).json()
    placed = next(p for p in w["proposals"] if p["id"] == new["id"])
    assert placed["status"] == "kept" and placed["recipe_id"] is not None and placed["draft"] is None


def test_week_has_no_one_off_needs_any_more(client):
    """One-off needs of the week removed (Mehdi, 18-12-2026): not in the week, not settable, not sent to the AI."""
    week = open_week(client)
    assert "needs" not in week
    r = client.patch(f"/api/weeks/{week['id']}", json={"needs": "picnic"})
    assert r.status_code == 200 and "needs" not in r.json()
