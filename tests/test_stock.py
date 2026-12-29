"""R-LAST: what lasts for weeks is bought again only when it runs out, not each time a recipe takes a spoon of it."""

from __future__ import annotations

from datetime import date, timedelta

import pytest
from sqlalchemy import select

from itadaki.domain import stock
from itadaki.models import ProductPrice
from itadaki.products import load, offer_of
from tests.test_api import configure

START = date(2026, 12, 29)


def days_before(*bought):
    return [(START - timedelta(days=d), n) for d, n in bought]


@pytest.mark.parametrize(
    ("aisle", "name", "expected"),
    [(a, "Produit", True) for a in ("Épicerie", "Boissons", "Maison", "")]
    + [(a, "Produit", False) for a in ("Frais", "Fruits et légumes", "Crèmerie", "Viande", "Charcuterie, traiteur")]
    + [("Épicerie", "Thon", True), ("Frais", "Riz", False)]  # the aisle comes before the name
    + [("", n, False) for n in ("Escalope de dinde", "Mozzarella", "Œuf", "Carotte")]
    + [("", n, True) for n in ("Thon en boîte", "Épinards surgelés", "Lentilles", "Muscade", "Bouillon de volaille")],
)
def test_R_LAST_01_what_is_not_fresh_keeps(aisle, name, expected):
    assert stock.keeps(aisle, name) is expected


def test_R_LAST_02_the_rhythm_of_the_invoices_says_when_it_runs_out():
    # Two packs in 40 days, that is 20 days each: the last one, bought 10 days before, lasts 10 more days.
    assert stock.lasts_until(days_before((50, 1), (30, 1), (10, 1))) == START + timedelta(days=10)
    assert stock.lasts_until(days_before((50, 1), (30, 1), (10, 2))) == START + timedelta(days=30)
    assert stock.lasts_until(days_before((30, 1), (10, 1))) is None  # bought twice: too few to tell
    assert stock.lasts_until(days_before((30, 1), (30, 1), (10, 1))) is None  # twice the same day counts once


@pytest.mark.parametrize(
    ("last_until", "big", "answer", "recent", "expected"),
    [
        (7, False, None, False, ("home", "rhythm")),  # until the end of the week
        (6, False, None, False, ("buy", "rhythm")),  # it would run out during the week
        (None, False, None, False, ("ask", "unknown")),
        (30, True, None, True, ("ask", "big")),  # more than half a pack: no rhythm can tell
        (None, False, None, True, ("home", "recent")),
        (0, False, None, True, ("home", "recent")),
        (0, False, True, False, ("home", "answer")),  # the answer of the week comes before everything
        (30, True, True, True, ("home", "answer")),
        (30, False, False, True, ("buy", "answer")),
    ],
)
def test_R_LAST_03_the_rhythm_decides_and_asks_only_when_it_cannot(last_until, big, answer, recent, expected):
    until = None if last_until is None else START + timedelta(days=last_until)
    assert stock.decide(START, until, big, answer, recent) == expected


# ---------------------------------------------------------------- the shopping list


def linked(client, name, amount, unit, section="Épicerie"):
    p = client.post("/api/products", json={"name": name, "amount": amount, "amount_unit": unit}).json()
    client.put(f"/api/products/{p['id']}", json={**p, "section": section})
    client.put(f"/api/products/{p['id']}/offers/carrefour", json={"price": 2})
    client.put("/api/ingredients", json={"name": name, "product_ids": [p["id"]]})
    return p["id"]


def invoiced(app, product_id, *days):
    with app.state.db.sessions() as s:
        offer = offer_of(load(s, product_id), "carrefour")
        offer.prices += [ProductPrice(day=date.fromisoformat(d), price=2, source="invoice", bought=1) for d in days]
        s.commit()


def week_with(client, day, *items):
    """A week whose menu takes these ingredients, and its shopping list."""
    configure(client, shopping_categories=["Épicerie", "Légumes"])
    lines = [{"name": n, "quantity": q, "unit": u} for n, q, u in items]
    body = {"name": f"Plat {day}", "base_servings": 4, "ingredients": lines, "status": "again"}
    dish = client.post("/api/recipes", json=body).json()["id"]
    w = client.post(f"/api/weeks/by-date/{day}").json()
    w = client.post(f"/api/weeks/{w['id']}/proposals", json={"recipe_id": dish}).json()
    slot = next(s for s in w["slots"] if s["covered"] and not s["fixed"])
    client.patch(
        f"/api/weeks/{w['id']}/slots/{slot['id']}", json={"proposal_id": w["proposals"][-1]["id"], "guests": 4}
    )
    client.post(f"/api/weeks/{w['id']}/shopping")
    return w["id"]


def line(client, wid, name):
    out = client.get(f"/api/weeks/{wid}/shopping").json()
    item = next(i for i in out["items"] if i["name"] == name)
    return item["id"], out["products"]["lines"][str(item["id"])], out["products"]


def test_R_LAST_03_a_spoon_of_what_is_at_home_is_not_bought(client, app):
    oil = linked(client, "Huile test", 1, "l")
    wid = week_with(client, "2026-12-29", ("Huile test", 2, "c. à s."))
    _, got, view = line(client, wid, "Huile test")
    assert (got["stock"]["state"], got["stock"]["why"]) == ("ask", "unknown")
    assert view["plan"]["best"]["total"] == 2  # without an answer, it is bought as before

    invoiced(app, oil, "2026-10-06", "2026-11-10", "2026-12-15")  # one litre lasts 35 days
    item, got, view = line(client, wid, "Huile test")
    assert got["stock"] == {"state": "home", "why": "rhythm", "last": "2026-12-15", "until": "2027-01-19"}
    assert (got["ignored"], got["choices"], view["plan"], view["missing"]) == (True, [], None, 0)

    url = f"/api/weeks/{wid}/shopping/items/{item}/stock"
    out = client.put(url, json={"left": False}).json()["products"]
    assert (out["lines"][str(item)]["stock"]["state"], out["plan"]["best"]["total"]) == ("buy", 2)


def test_R_LAST_03_an_answer_outlives_a_new_list_and_counts_for_four_weeks(client):
    linked(client, "Muscade test", 30, "g")
    wid = week_with(client, "2026-12-29", ("Muscade test", 1, "c. à c."))
    item, _, _ = line(client, wid, "Muscade test")
    client.put(f"/api/weeks/{wid}/shopping/items/{item}/stock", json={"left": True})
    client.post(f"/api/weeks/{wid}/shopping")  # made again
    assert line(client, wid, "Muscade test")[1]["stock"]["why"] == "answer"
    for day, expected in (("2027-01-26", ("home", "recent")), ("2027-02-02", ("ask", "unknown"))):
        later = week_with(client, day, ("Muscade test", 1, "c. à c."))
        got = line(client, later, "Muscade test")[1]["stock"]
        assert (got["state"], got["why"]) == expected


def test_R_LAST_01_fresh_food_is_never_asked_and_the_user_has_the_last_word(client):
    linked(client, "Carotte test", 1, "kg", section="Légumes")
    linked(client, "Riz test", 500, "g")
    wid = week_with(client, "2026-12-29", ("Carotte test", 100, "g"), ("Riz test", 400, "g"), ("Farine test", 10, "g"))
    assert line(client, wid, "Carotte test")[1]["stock"] is None
    assert line(client, wid, "Riz test")[1]["stock"]["why"] == "big"
    assert line(client, wid, "Farine test")[1]["stock"] is None  # no product: nothing is known of it
    client.put("/api/ingredients", json={"name": "Carotte test", "lasting": True})
    client.put("/api/ingredients", json={"name": "Riz test", "lasting": False})
    client.put("/api/ingredients", json={"name": "Farine test", "lasting": True})
    assert line(client, wid, "Carotte test")[1]["stock"]["state"] == "ask"
    assert line(client, wid, "Riz test")[1]["stock"] is None
    assert line(client, wid, "Farine test")[1]["stock"]["state"] == "ask"
    client.put("/api/ingredients", json={"name": "Riz test", "ignored": False})  # not given: not changed
    assert {i["name"]: i["lasting"] for i in client.get("/api/ingredients").json()}["Riz test"] is False
    client.put("/api/ingredients", json={"name": "Riz test", "lasting": None})  # back to its aisle
    item, got, _ = line(client, wid, "Riz test")
    assert got["stock"]["why"] == "big"


def test_R_LAST_01_what_the_user_adds_to_the_list_is_bought(client):
    linked(client, "Sel test", 1, "kg")
    wid = week_with(client, "2026-12-29", ("Poivre test", 1, "g"))
    out = client.post(f"/api/weeks/{wid}/shopping/items", json={"name": "Sel test"}).json()
    item = next(i["id"] for i in out["items"] if i["name"] == "Sel test")
    assert out["products"]["lines"][str(item)]["stock"] is None
    assert client.put(f"/api/weeks/{wid}/shopping/items/{item}/stock", json={"left": True}).status_code == 409


def test_R_LAST_02_only_the_purchases_before_the_week_count(client, app):
    p = linked(client, "Moutarde test", 415, "g")
    invoiced(app, p, "2026-10-06", "2026-11-10", "2026-12-29")  # the last one is the order of this very list
    wid = week_with(client, "2026-12-29", ("Moutarde test", 1, "c. à s."))
    assert line(client, wid, "Moutarde test")[1]["stock"]["why"] == "unknown"
    with app.state.db.sessions() as s:
        assert len(s.scalars(select(ProductPrice).where(ProductPrice.source == "invoice")).all()) == 3


# ---------------------------------------------------------------- R-LAST-04: what no recipe uses


@pytest.mark.parametrize(
    ("until", "expected"),
    [("2027-01-04", True), ("2027-01-05", False), ("2026-12-01", True), ("2026-11-30", False), (None, False)],
)
def test_R_LAST_04_proposed_when_it_runs_out_this_week_until_it_is_given_up(until, expected):
    assert stock.to_restock(START, date.fromisoformat(until) if until else None) is expected


def restocks(client, wid):
    return {x["name"]: x for x in client.get(f"/api/weeks/{wid}/shopping").json()["products"]["restock"]}


def test_R_LAST_04_a_product_of_no_recipe_goes_on_the_list_when_it_runs_out(client, app):
    ids = {}
    for name in ("Papier toilette test", "Lessive test", "Riz test", "Savon test"):
        ids[name] = client.post("/api/products", json={"name": name}).json()["id"]
    invoiced(app, ids["Papier toilette test"], "2026-10-06", "2026-11-10", "2026-12-01")  # 28 days: 2026-12-29
    invoiced(app, ids["Lessive test"], "2026-10-06", "2026-11-10")  # two purchases tell nothing
    invoiced(app, ids["Riz test"], "2026-10-06", "2026-11-10", "2026-12-01")
    invoiced(app, ids["Savon test"], "2026-10-06", "2026-11-10", "2026-12-01")
    client.put("/api/ingredients", json={"name": "Riz test", "product_ids": [ids["Riz test"]]})
    client.put(f"/api/products/{ids['Savon test']}/offers/carrefour", json={"price": 2})
    wid = week_with(client, "2026-12-29", ("Riz test", 100, "g"))  # a recipe uses it: the menu decides
    got = restocks(client, wid)
    assert set(got) == {"Papier toilette test", "Savon test"}
    paper = got["Papier toilette test"]
    assert (paper["last"], paper["until"]) == ("2026-12-01", "2026-12-29")

    url = f"/api/weeks/{wid}/shopping/restock"
    out = client.put(f"{url}/{ids['Savon test']}", json={"left": False}).json()
    client.put(f"{url}/{ids['Savon test']}", json={"left": False})  # twice: once on the list
    client.post(f"/api/weeks/{wid}/shopping")  # made again: it stays
    item, got, _ = line(client, wid, "Savon test")
    assert [c["product_id"] for c in got["choices"]] == [ids["Savon test"]]
    assert sum(i["name"] == "Savon test" for i in out["items"]) == 1
    assert set(restocks(client, wid)) == {"Papier toilette test"}
    client.delete(f"/api/weeks/{wid}/shopping/items/{item}")
    assert "Savon test" in restocks(client, wid)  # off the list: proposed again

    client.put(f"{url}/{ids['Papier toilette test']}", json={"left": True})
    assert "Papier toilette test" not in restocks(client, wid)
    later = client.post("/api/weeks/by-date/2027-01-05").json()["id"]
    assert "Papier toilette test" not in restocks(client, later)  # the answer still holds
    client.put(f"{url}/{ids['Papier toilette test']}", json={"left": None})  # taken back
    assert "Papier toilette test" in restocks(client, wid)
    assert client.put(f"{url}/999", json={"left": True}).status_code == 404


# ---------------------------------------------------------------- R-LAST-05: said without waiting for a list


def ingredient(client, name):
    return next(i for i in client.get("/api/ingredients").json() if i["name"] == name)


def test_R_LAST_05_what_is_already_at_home_is_said_once_for_several_ingredients(client):
    """The clock is on 2026-12-21, in the week that begins on 2026-12-15."""
    spices = ("Paprika test", "Poivre test", "Sel test")
    wid = week_with(client, "2026-12-22", *((n, 1, "g") for n in (*spices, "Curry test")))
    assert line(client, wid, "Paprika test")[1]["stock"] is None  # no product: to be chosen
    assert (ingredient(client, "Paprika test")["keeps"], ingredient(client, "Paprika test")["home_until"]) == (
        True,
        None,
    )
    out = client.put("/api/ingredients/home", json={"names": list(spices), "home": "have"})
    assert {i["name"]: i["home_until"] for i in out.json()} == {n: "2027-01-18" for n in spices} | {"Curry test": None}
    _, got, view = line(client, wid, "Paprika test")
    assert (got["stock"]["state"], got["ignored"], view["missing"]) == ("home", True, 1)

    for day, state in (("2027-01-12", "home"), ("2027-01-19", "ask")):  # four weeks, then the question
        later = week_with(client, day, ("Paprika test", 1, "g"))
        assert line(client, later, "Paprika test")[1]["stock"]["state"] == state

    client.put("/api/ingredients/home", json={"names": ["Poivre test"], "home": "never"})  # bought elsewhere
    assert (ingredient(client, "Poivre test")["ignored"], ingredient(client, "Poivre test")["home_until"]) == (
        True,
        None,
    )
    _, got, view = line(client, wid, "Poivre test")
    assert (got["ignored"], got["stock"], view["missing"]) == (True, None, 1)
    client.put("/api/ingredients", json={"name": "Poivre test", "home": "need"})
    _, got, view = line(client, wid, "Poivre test")
    assert (got["ignored"], view["missing"]) == (False, 2)
    assert client.put("/api/ingredients/home", json={"names": [], "home": "have"}).status_code == 422
    assert client.put("/api/ingredients/home", json={"names": ["Sel test"], "home": "later"}).status_code == 422


def test_R_LAST_05_the_last_word_wins_over_the_answers_of_the_lists(client):
    linked(client, "Muscade test", 30, "g")
    wid = week_with(client, "2026-12-22", ("Muscade test", 1, "g"))
    item, _, _ = line(client, wid, "Muscade test")
    client.put(f"/api/weeks/{wid}/shopping/items/{item}/stock", json={"left": False})
    assert ingredient(client, "Muscade test")["home_until"] is None  # to be bought that week
    client.put("/api/ingredients", json={"name": "Muscade test", "home": "have"})
    assert line(client, wid, "Muscade test")[1]["stock"]["state"] == "home"
    client.put("/api/ingredients", json={"name": "Muscade test", "lasting": False})  # the user has the last word
    assert line(client, wid, "Muscade test")[1]["stock"] is None
    assert ingredient(client, "Muscade test")["keeps"] is False
