"""R-COOK-01: kitchen mode."""

from __future__ import annotations

from itadaki.domain.kitchen import timers
from tests.conftest import seed
from tests.test_api import configure, open_week


def test_R_COOK_01_timers_are_read_in_the_steps():
    assert timers("Laisser mijoter 20 à 30 minutes.") == [20]
    assert timers("Cuire 6 min, puis 2 min de repos.") == [6, 2]
    assert timers("Four 1 h 30, ou 2 heures à 150 °C.") == [90, 120]
    assert timers("Saler, poivrer.") == []
    assert timers("Cuire 10 min puis encore 10 min.") == [10]
    assert timers("3 minutes") == [3]


def test_R_COOK_01_recipe_quantities_follow_the_guests(client):
    ids = seed(client)
    k = client.get(f"/api/recipes/{ids['Hachis test']}/kitchen", params={"guests": 2}).json()
    assert k["guests"] == 2 and k["title"] == "Hachis test"
    items = {i["name"]: i for i in k["sections"][0]["ingredients"]}
    # the units of the recipe are kept: the cook reads the recipe
    assert (items["Pomme de terre"]["quantity"], items["Pomme de terre"]["unit"]) == (0.5, "kg")
    # default: the servings of the recipe
    assert client.get(f"/api/recipes/{ids['Hachis test']}/kitchen").json()["guests"] == 4


def test_R_COOK_01_meal_starts_with_its_guests_and_can_change(client):
    ids = seed(client)
    configure(client, people=[{"name": "A"}, {"name": "B"}, {"name": "C"}])
    w = open_week(client)
    w = client.post(f"/api/weeks/{w['id']}/proposals", json={"recipe_id": ids["Hachis test"]}).json()
    slot = next(s for s in w["slots"] if s["covered"])
    client.patch(f"/api/weeks/{w['id']}/slots/{slot['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    k = client.get(f"/api/weeks/{w['id']}/slots/{slot['id']}/kitchen").json()
    assert k["guests"] == 3
    potatoes = next(i for i in k["sections"][0]["ingredients"] if i["name"] == "Pomme de terre")
    assert potatoes["quantity"] == 0.75
    k = client.get(f"/api/weeks/{w['id']}/slots/{slot['id']}/kitchen", params={"guests": 4}).json()
    assert next(i for i in k["sections"][0]["ingredients"] if i["name"] == "Pomme de terre")["quantity"] == 1


def test_R_COOK_01_free_meal_has_nothing_to_cook(client):
    w = open_week(client)
    slot = w["slots"][0]
    assert client.get(f"/api/weeks/{w['id']}/slots/{slot['id']}/kitchen").status_code == 404
