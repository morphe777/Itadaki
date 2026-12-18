"""Search everywhere, Cmd+K (R-SEARCH-03)."""

from __future__ import annotations

from tests.conftest import seed
from tests.test_api import open_week


def test_R_SEARCH_03_finds_every_domain_grouped(client):
    ids = seed(client)
    client.post("/api/components", json={"name": "Poulet pané", "category": "protein"})
    client.post("/api/ideas", json={"name": "Poulet yakitori", "note": "vu chez des amis"})
    week = open_week(client)
    wid = week["id"]
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids["Curry test"]}).json()
    slot = next(s for s in w["slots"] if s["covered"] and not s["fixed"])
    client.patch(f"/api/weeks/{wid}/slots/{slot['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    assert client.post(f"/api/weeks/{wid}/shopping").status_code == 200
    r = client.get("/api/search", params={"q": "poulet"}).json()
    assert [x["title"] for x in r["recipes"]] == ["Curry test"]  # found by an ingredient
    assert [x["title"] for x in r["components"]] == ["Poulet pané"]
    assert [x["title"] for x in r["ideas"]] == ["Poulet yakitori"]
    assert r["shopping"][0]["id"] == "2026-12-22" and "Poulet" in r["shopping"][0]["detail"]
    r = client.get("/api/search", params={"q": "CURRY tést"}).json()  # case and accents ignored, every word
    assert [x["title"] for x in r["recipes"]] == ["Curry test"]
    assert r["weeks"][0] == {"id": "2026-12-22", "title": "2026-12-22", "detail": "Curry test"}
    assert client.get("/api/search", params={"q": "  "}).json() == {
        "recipes": [],
        "components": [],
        "ideas": [],
        "weeks": [],
        "shopping": [],
    }


def test_R_SEARCH_03_read_token_may_search(client):
    token = client.post("/api/tokens", json={"name": "r", "scope": "read"}).json()["token"]
    client.post("/api/auth/logout")
    assert client.get("/api/search", params={"q": "x"}).status_code == 401
    assert client.get("/api/search", params={"q": "x"}, headers={"Authorization": f"Bearer {token}"}).status_code == 200
