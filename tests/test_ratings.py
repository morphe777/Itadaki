"""R-RATE-01: a past meal is rated in two taps; the rating reaches the recipe and the engine."""

from __future__ import annotations

from itadaki.domain.checker import CheckContext, Dish, check
from tests.conftest import seed


def past_week_with(client, recipe_id):
    """The week of 15-12-2026 (the clock is on 21-12-2026), the recipe placed on Saturday 19 dinner."""
    w = client.post("/api/weeks/by-date/2026-12-15").json()
    w = client.post(f"/api/weeks/{w['id']}/proposals", json={"recipe_id": recipe_id}).json()
    slot = next(s for s in w["slots"] if s["day"] == "2026-12-19" and s["meal"] == "dinner")
    client.patch(f"/api/weeks/{w['id']}/slots/{slot['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    return w["id"], slot["id"]


def test_R_RATE_01_the_last_rating_is_the_status_of_the_recipe(client):
    ids = seed(client)
    wid, sid = past_week_with(client, ids["Pâtes test"])
    status = lambda: client.get(f"/api/recipes/{ids['Pâtes test']}").json()["status"]  # noqa: E731
    assert status() == "discovery"
    for rating in ("improve", "again", "failed"):
        client.put(f"/api/weeks/{wid}/slots/{sid}/rating", json={"rating": rating})
        assert status() == rating
    assert client.put(f"/api/weeks/{wid}/slots/{sid}/rating", json={"rating": "good"}).status_code == 422


def test_R_RATE_02_a_failed_recipe_is_not_found_by_the_search(client):
    seed(client)
    assert client.get("/api/search", params={"q": "Gratin"}).json()["recipes"] == []
    assert [r["title"] for r in client.get("/api/search", params={"q": "Curry"}).json()["recipes"]] == ["Curry test"]


def test_R_RATE_01_pending_meals_then_rated(client):
    ids = seed(client)
    wid, sid = past_week_with(client, ids["Pâtes test"])
    pending = client.get("/api/ratings/pending").json()
    assert [(p["slot_id"], p["label"], p["day"]) for p in pending] == [(sid, "Pâtes test", "2026-12-19")]
    r = client.put(f"/api/weeks/{wid}/slots/{sid}/rating", json={"rating": "again", "comment": "Top"})
    assert r.json() == {"slot_id": sid, "rating": "again", "comment": "Top"}
    assert client.get("/api/ratings/pending").json() == []
    recipe = client.get(f"/api/recipes/{ids['Pâtes test']}").json()
    assert recipe["status"] == "again"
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
    r = client.put(f"/api/weeks/{w['id']}/slots/{sid}/rating", json={"rating": "again"})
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
    plate = Dish("Nuggets + riz + haricots", [], [], None, "again", (1, 2, 3))
    assert check([plate], ctx) == ["« Nuggets + riz + haricots » est une recette rejetée : jamais reproposée."]


def test_R_RATE_01_what_to_change_goes_to_the_recipe_until_it_is_rated_otherwise(client):
    ids = seed(client)
    wid, sid = past_week_with(client, ids["Hachis test"])
    url, recipe = f"/api/weeks/{wid}/slots/{sid}/rating", f"/api/recipes/{ids['Hachis test']}"
    client.put(url, json={"rating": "improve", "comment": "Moins de lait"})
    assert client.get(recipe).json()["to_change"] == "Moins de lait"
    client.put(url, json={"rating": "again", "comment": "Parfait"})
    assert client.get(recipe).json()["to_change"] == ""
