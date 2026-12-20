"""Times of a recipe (R-TIME-01) and placement within the time allowed for each meal (R-PLACE-02)."""

from __future__ import annotations

from itadaki.domain.timing import fits, total_minutes
from tests.conftest import stock
from tests.test_api import configure, open_week, run_engine


def recipe(client, name, prep=None, cook=None):
    body = {"name": name, "ingredients": [], "steps": [], "prep_minutes": prep, "cook_minutes": cook}
    r = client.post("/api/recipes", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def test_R_TIME_01_time_of_a_dish():
    assert total_minutes(10, 20) == 30
    assert total_minutes(15, None) == 15  # only what is known
    assert total_minutes(None, None) is None
    assert not fits(None, 20) and fits(None, None) and fits(90, None) and fits(20, 20)
    assert not fits(21, 20)


def test_R_TIME_01_recipe_keeps_and_clears_its_times(client):
    r = recipe(client, "Gratin", prep=20, cook=45)
    assert (r["prep_minutes"], r["cook_minutes"]) == (20, 45)
    body = {**r, "prep_minutes": None}
    r = client.put(f"/api/recipes/{r['id']}", json=body).json()
    assert (r["prep_minutes"], r["cook_minutes"]) == (None, 45)
    assert client.post("/api/recipes", json={"name": "x", "prep_minutes": -1}).status_code == 422


def test_R_PLACE_02_each_dish_goes_where_its_time_fits(client):
    cfg = client.get("/api/config").json()
    limits = {"tue-dinner": 30, "wed-dinner": 60, "thu-dinner": None}
    for s in cfg["typical_week"]:
        s["covered"] = s["key"] in limits
        s["max_minutes"] = limits.get(s["key"])
    configure(client, typical_week=cfg["typical_week"])
    wid = open_week(client)["id"]
    slots = {}
    for name, prep, cook in (("Inconnu", None, None), ("Rapide", 10, 10), ("Moyen", 45, None), ("Long", 30, 90)):
        rid = recipe(client, name, prep, cook)["id"]
        w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": rid}).json()
    by_label = {p["label"]: p for p in w["proposals"]}
    assert by_label["Long"]["minutes"] == 120 and by_label["Inconnu"]["minutes"] is None
    for p in w["proposals"]:
        client.patch(f"/api/weeks/{wid}/proposals/{p['id']}", json={"status": "kept"})
    w = client.post(f"/api/weeks/{wid}/place").json()
    names = {p["id"]: p["label"] for p in w["proposals"]}
    for s in w["slots"]:
        if s["proposal_id"]:
            slots[s["day"], s["meal"]] = names[s["proposal_id"]]
    # Longest first: Long only fits Thursday, Moyen fits Wednesday, Rapide takes Tuesday; no meal left for Inconnu.
    assert slots == {
        ("2026-12-22", "dinner"): "Rapide",
        ("2026-12-23", "dinner"): "Moyen",
        ("2026-12-24", "dinner"): "Long",
    }
    assert w["placed_now"] == 3


def test_R_PLACE_02_a_dish_too_long_for_every_free_meal_stays_to_place(client):
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        s["covered"] = s["key"] == "tue-dinner"
        s["max_minutes"] = 30 if s["key"] == "tue-dinner" else None
    configure(client, typical_week=cfg["typical_week"])
    wid = open_week(client)["id"]
    rid = recipe(client, "Pot-au-feu", 30, 180)["id"]
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": rid}).json()
    client.patch(f"/api/weeks/{wid}/proposals/{w['proposals'][0]['id']}", json={"status": "kept"})
    assert client.post(f"/api/weeks/{wid}/place").json()["placed_now"] == 0


def test_R_TIME_01_engine_discoveries_carry_their_times(client):
    stock(client, 1)
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        s["max_minutes"] = 25 if s["key"] == "tue-dinner" else None
    configure(client, typical_week=cfg["typical_week"], new_per_week=1, bonus_count=0)
    w = run_engine(client, open_week(client)["id"])
    new = next(p for p in w["proposals"] if p["kind"] == "recipe" and p["draft"])
    assert new["minutes"] == 25  # the fake engine writes 10 + 15 minutes
