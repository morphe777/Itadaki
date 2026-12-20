"""R-RATE-01: a past meal is rated in two taps; the rating reaches the recipe and the engine."""

from __future__ import annotations

from itadaki.domain.checker import CheckContext, Dish, check
from itadaki.domain.rating import status_after
from tests.conftest import seed


def past_week_with(client, recipe_id):
    """The week of 15-12-2026 (the clock is on 21-12-2026), the recipe placed on Saturday 19 dinner."""
    w = client.post("/api/weeks/by-date/2026-12-15").json()
    w = client.post(f"/api/weeks/{w['id']}/proposals", json={"recipe_id": recipe_id}).json()
    slot = next(s for s in w["slots"] if s["day"] == "2026-12-19" and s["meal"] == "dinner")
    client.patch(f"/api/weeks/{w['id']}/slots/{slot['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    return w["id"], slot["id"]


def test_R_RATE_01_status_after_a_rating():
    assert status_after("to_test", "good") == "validated"
    assert status_after("to_test", "again") == "validated"
    assert status_after("validated", "failed") == "failed"
    assert status_after("validated", "good") == "validated"
    assert status_after("to_test", "") == "to_test"


def test_R_RATE_01_pending_meals_then_rated(client):
    ids = seed(client)
    wid, sid = past_week_with(client, ids["Pâtes test"])
    pending = client.get("/api/ratings/pending").json()
    assert [(p["slot_id"], p["label"], p["day"]) for p in pending] == [(sid, "Pâtes test", "2026-12-19")]
    r = client.put(f"/api/weeks/{wid}/slots/{sid}/rating", json={"rating": "again", "comment": "Top"})
    assert r.json() == {"slot_id": sid, "rating": "again", "comment": "Top"}
    assert client.get("/api/ratings/pending").json() == []
    recipe = client.get(f"/api/recipes/{ids['Pâtes test']}").json()
    assert (recipe["status"], recipe["last_rating"]) == ("validated", "again")
    week = client.get(f"/api/weeks/{wid}").json()
    assert next(s for s in week["slots"] if s["id"] == sid)["rating"] == "again"


def test_R_RATE_01_failed_meal_makes_a_failed_recipe(client):
    ids = seed(client)
    wid, sid = past_week_with(client, ids["Hachis test"])
    client.put(f"/api/weeks/{wid}/slots/{sid}/rating", json={"rating": "failed"})
    assert client.get(f"/api/recipes/{ids['Hachis test']}").json()["status"] == "failed"


def test_R_RATE_01_free_meal_cannot_be_rated(client):
    w = client.post("/api/weeks/by-date/2026-12-15").json()
    sid = w["slots"][0]["id"]
    r = client.put(f"/api/weeks/{w['id']}/slots/{sid}/rating", json={"rating": "good"})
    assert r.status_code == 409


def test_R_RATE_01_today_and_older_than_a_week_are_not_pending(client):
    ids = seed(client)
    w = client.post("/api/weeks/by-date/2026-12-08").json()  # meals of 8 to 15-12: older than 7 days but 14, 15
    w = client.post(f"/api/weeks/{w['id']}/proposals", json={"recipe_id": ids["Curry test"]}).json()
    old = next(s for s in w["slots"] if s["day"] == "2026-12-10")
    client.patch(f"/api/weeks/{w['id']}/slots/{old['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    assert client.get("/api/ratings/pending").json() == []


def test_R_RATE_01_failed_plate_is_refused_by_the_checker():
    ctx = CheckContext(excluded_terms=[], equipment=[], expected_count=1, failed_plates=[(1, 2, 3)])
    plate = Dish("Nuggets + riz + haricots", [], [], None, "validated", (1, 2, 3))
    assert check([plate], ctx) == ["« Nuggets + riz + haricots » est une recette rejetée : jamais reproposée."]
