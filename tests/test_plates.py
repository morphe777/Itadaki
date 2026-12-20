"""Composed plates: structure, time, starter components, composing by hand (R-PLATE-01/02, R-TIME-02)."""

from __future__ import annotations

from itadaki.domain import plate
from itadaki.starter import STARTER
from tests.test_api import configure, open_week


def component(client, name, category, minutes=None, **kw):
    body = {
        "name": name,
        "category": category,
        "minutes": minutes,
        "ingredients": [{"name": name, "quantity_per_person": 100, "unit": "g"}],
        **kw,
    }
    r = client.post("/api/components", json=body)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_R_PLATE_01_structure():
    assert plate.valid_by_hand(["protein"]) and plate.valid_by_hand(["protein", "starch", "vegetable", "sauce"])
    assert not plate.valid_by_hand([]) and not plate.valid_by_hand(["protein", "protein"])
    assert plate.valid_by_hand(["protein", "starch", *["vegetable"] * 4])
    assert not plate.valid_by_hand(["vegetable"] * 5) and not plate.valid_by_hand(["sauce", "sauce"])
    assert plate.complete(["protein", "starch", "vegetable"])
    assert plate.complete(["protein", "starch", "vegetable", "vegetable"])
    assert not plate.complete(["protein", "starch", *["vegetable"] * 5])
    assert not plate.complete(["protein", "starch"])


def test_R_TIME_02_longest_component():
    assert plate.minutes([12, None, 30]) == 30
    assert plate.minutes([None, None]) is None and plate.minutes([]) is None


def test_R_PLATE_02_starter_components_are_added_once(client):
    component(client, "riz", "starch", minutes=99)  # the family's own stays as it is
    assert client.post("/api/components/starter").json() == {"added": len(STARTER) - 1}
    assert client.post("/api/components/starter").json() == {"added": 0}
    rows = client.get("/api/components").json()
    assert [c["minutes"] for c in rows if c["name"].lower() == "riz"] == [99]
    assert {c["category"] for c in rows} == set(plate.CATEGORIES)
    beans = next(c for c in rows if c["name"] == "Haricots verts")
    assert beans["year_round"] is True and beans["minutes"] == 12


def test_R_PLATE_01_compose_place_change_and_shop(client):
    configure(client, people=[{"name": "A"}, {"name": "B"}])
    ids = {
        n: component(client, n, c, m)
        for n, c, m in (("Nuggets", "protein", 15), ("Riz", "starch", 12), ("Pois", "vegetable", None))
    }
    other = component(client, "Purée", "starch", 35)
    wid = open_week(client)["id"]
    w = client.post(f"/api/weeks/{wid}/proposals", json={"component_ids": list(ids.values())}).json()
    p = w["proposals"][0]
    assert (p["kind"], p["label"], p["minutes"]) == ("plate", "Nuggets + Riz + Pois", 15)
    client.patch(f"/api/weeks/{wid}/slots/{w['slots'][0]['id']}", json={"proposal_id": p["id"]})
    url = f"/api/weeks/{wid}/proposals/{p['id']}/components"
    w = client.put(url, json={"component_ids": [ids["Nuggets"], other]}).json()
    assert w["proposals"][0]["label"] == "Nuggets + Purée" and w["proposals"][0]["minutes"] == 35
    assert w["slots"][0]["proposal_id"] == p["id"]  # still on its meal
    items = client.post(f"/api/weeks/{wid}/shopping").json()["items"]
    assert {(i["name"], i["quantity"]) for i in items} == {("Nuggets", 200), ("Purée", 200)}
    # two starches, nothing, an unknown component: refused, the plate is unchanged
    assert client.put(url, json={"component_ids": [ids["Riz"], other]}).status_code == 422
    assert client.put(url, json={"component_ids": []}).status_code == 404
    assert client.put(url, json={"component_ids": [999]}).status_code == 404
    assert client.get(f"/api/weeks/{wid}").json()["proposals"][0]["label"] == "Nuggets + Purée"


def test_R_PLATE_01_a_recipe_is_not_a_plate(client):
    rid = client.post("/api/recipes", json={"name": "X"}).json()["id"]
    cid = component(client, "Riz", "starch")
    wid = open_week(client)["id"]
    p = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": rid}).json()["proposals"][0]
    r = client.put(f"/api/weeks/{wid}/proposals/{p['id']}/components", json={"component_ids": [cid]})
    assert r.status_code == 404


def test_R_PLATE_01_several_vegetables_by_hand(client):
    steak, potatoes = component(client, "Steak haché", "protein", 10), component(client, "Pommes sautées", "starch", 25)
    veg = [component(client, n, "vegetable", 30) for n in ("Courgettes", "Carottes rôties", "Pois", "Navets", "Choux")]
    wid = open_week(client)["id"]
    url = f"/api/weeks/{wid}/proposals"
    p = client.post(url, json={"component_ids": [steak, potatoes, *veg[:2]]}).json()["proposals"][0]
    assert p["label"] == "Steak haché + Pommes sautées + Courgettes + Carottes rôties" and p["minutes"] == 30
    change = f"{url}/{p['id']}/components"
    assert client.put(change, json={"component_ids": [steak, *veg[:4]]}).status_code == 200
    assert client.put(change, json={"component_ids": [steak, *veg]}).status_code == 422  # five
    assert client.put(change, json={"component_ids": [steak, veg[0], veg[0]]}).status_code == 422  # twice the same


def test_R_PLATE_03_vegetables_share_one_portion(client):
    assert plate.portion("vegetable", ["protein", "vegetable", "vegetable"]) == 0.5
    assert plate.portion("protein", ["protein", "vegetable", "vegetable"]) == 1
    assert plate.portion("vegetable", ["vegetable"]) == 1
    configure(client, people=[{"name": "A"}, {"name": "B"}])
    ids = [component(client, "Steak", "protein", 10)]
    ids += [component(client, n, "vegetable", 20) for n in ("Courgettes", "Navets", "Choux", "Pois")]
    w = open_week(client)
    w = client.post(f"/api/weeks/{w['id']}/proposals", json={"component_ids": ids}).json()
    p, slot = w["proposals"][0], w["slots"][0]
    client.patch(f"/api/weeks/{w['id']}/slots/{slot['id']}", json={"proposal_id": p["id"]})

    def bought():
        return {i["name"]: i["quantity"] for i in client.post(f"/api/weeks/{w['id']}/shopping").json()["items"]}

    # 100 g a person: one portion of vegetables in all, whatever their number; the meat stays whole
    assert bought() == {"Steak": 200, "Courgettes": 50, "Navets": 50, "Choux": 50, "Pois": 50}
    client.put(f"/api/weeks/{w['id']}/proposals/{p['id']}/components", json={"component_ids": ids[:3]})
    assert bought() == {"Steak": 200, "Courgettes": 100, "Navets": 100}
    kitchen = client.get(f"/api/weeks/{w['id']}/slots/{slot['id']}/kitchen").json()
    assert [s["ingredients"][0]["quantity"] for s in kitchen["sections"]] == [200, 100, 100]
