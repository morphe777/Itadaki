"""R-SHOP-04..06: what is done by hand on the list is kept when it is made again; the aisle comes from the product."""

from __future__ import annotations

from sqlalchemy import select

from itadaki.models import ShoppingItem
from tests.test_api import configure, open_week
from tests.test_stock import invoiced, linked, week_with


def items(client, wid, **params):
    """The list made again, by name."""
    r = client.post(f"/api/weeks/{wid}/shopping", params=params)
    assert r.status_code == 200
    return {i["name"]: i for i in r.json()["items"]}


def guests(client, wid, n):
    slot = next(s for s in client.get(f"/api/weeks/{wid}").json()["slots"] if s["proposal_id"])
    client.patch(f"/api/weeks/{wid}/slots/{slot['id']}", json={"guests": n})


def test_R_SHOP_04_a_new_list_keeps_what_was_done_by_hand(client):
    wid = week_with(client, "2026-12-29", ("Riz test", 400, "g"), ("Ail test", 1, "pièce"), ("Lait test", 20, "cl"))
    before = items(client, wid)
    url = f"/api/weeks/{wid}/shopping/items"
    client.patch(f"{url}/{before['Riz test']['id']}", json={"quantity": 1, "unit": "kg", "category": "Épicerie"})
    client.patch(f"{url}/{before['Lait test']['id']}", json={"name": "Lait d'avoine test"})
    client.delete(f"{url}/{before['Ail test']['id']}")
    client.post(url, json={"name": "Piles test"})
    now = items(client, wid)
    assert set(now) == {"Riz test", "Lait d'avoine test", "Piles test"}
    rice = now["Riz test"]
    assert (rice["id"], rice["quantity"], rice["unit"], rice["category"]) == (
        before["Riz test"]["id"],
        1,
        "kg",
        "Épicerie",
    )

    # The menu asks for something else: its new quantity, and what was deleted comes back. Nothing is missing.
    guests(client, wid, 8)
    now = items(client, wid)
    assert (now["Riz test"]["quantity"], now["Riz test"]["unit"], now["Riz test"]["category"]) == (800, "g", "Épicerie")
    assert (now["Ail test"]["quantity"], now["Lait d'avoine test"]["quantity"]) == (2, 40)

    # What the menu no longer takes leaves the list; what was typed stays.
    slot = next(s for s in client.get(f"/api/weeks/{wid}").json()["slots"] if s["proposal_id"])
    client.patch(f"/api/weeks/{wid}/slots/{slot['id']}", json={"off_track": "Restaurant"})
    assert set(items(client, wid)) == {"Piles test"}


def test_R_SHOP_04_start_over_forgets_the_changes_but_not_what_was_typed(client):
    wid = week_with(client, "2026-12-29", ("Riz test", 400, "g"), ("Ail test", 1, "pièce"))
    before = items(client, wid)
    url = f"/api/weeks/{wid}/shopping/items"
    client.patch(f"{url}/{before['Riz test']['id']}", json={"quantity": 5})
    client.delete(f"{url}/{before['Ail test']['id']}")
    client.post(url, json={"name": "Piles test"})
    now = items(client, wid, afresh=True)
    assert (set(now), now["Riz test"]["quantity"]) == ({"Riz test", "Ail test", "Piles test"}, 400)


def test_R_SHOP_05_the_aisle_is_the_one_of_the_product_until_one_is_chosen(client):
    linked(client, "Riz test", 1, "kg")
    linked(client, "Carotte test", 1, "kg", section="Légumes")
    wid = week_with(client, "2026-12-29", ("Riz test", 40, "g"), ("Carotte test", 40, "g"), ("Ail test", 1, "pièce"))
    now = items(client, wid)
    assert {n: i["category"] for n, i in now.items()} == {
        "Riz test": "Épicerie",
        "Carotte test": "Légumes",
        "Ail test": "",  # no product yet
    }
    client.patch(f"/api/weeks/{wid}/shopping/items/{now['Riz test']['id']}", json={"category": "Légumes"})
    assert items(client, wid)["Riz test"]["category"] == "Légumes"
    linked(client, "Ail test", 3, "pièce", section="Légumes")  # linked later: the list follows
    seen = client.get(f"/api/weeks/{wid}/shopping").json()["items"]
    assert next(i["category"] for i in seen if i["name"] == "Ail test") == "Légumes"


def test_R_SHOP_06_a_ticked_habit_goes_on_the_list_at_once(client):
    configure(
        client,
        habits=[{"name": "Compote", "category": "Dessert"}],
        consumables=[{"name": "PQ", "category": "Hygiène"}],
    )
    wid = open_week(client)["id"]
    url = f"/api/weeks/{wid}"

    def listed():
        return {i["name"]: i for i in client.get(f"{url}/shopping").json()["items"]}

    client.patch(url, json={"checked_habits": ["PQ", "Compote"]})
    assert {n: i["origin"] for n, i in listed().items()} == {"PQ": "consumable", "Compote": "habit"}
    client.patch(f"{url}/shopping/items/{listed()['PQ']['id']}", json={"quantity": 3})
    client.patch(url, json={"checked_habits": ["PQ"]})
    assert {n: i["quantity"] for n, i in listed().items()} == {"PQ": 3}
    assert items(client, wid)["PQ"]["quantity"] == 3
    client.delete(f"{url}/shopping/items/{listed()['PQ']['id']}")  # off the list: no longer ticked
    assert client.get(url).json()["checked_habits"] == []
    assert items(client, wid) == {}


def test_R_SHOP_07_a_product_chosen_among_mine_goes_on_the_list(client):
    def product(name, brand):
        p = client.post("/api/products", json={"name": name, "brand": brand, "amount": 500, "amount_unit": "g"}).json()
        client.put(f"/api/products/{p['id']}/offers/carrefour", json={"price": 2})
        return p["id"]

    first, second = product("Biscuits test", "Alpha"), product("Biscuits test", "Bêta")
    wid = open_week(client)["id"]
    url = f"/api/weeks/{wid}/shopping"
    for p in (first, second, second):  # twice: once on the list
        out = client.put(f"{url}/restock/{p}", json={"left": False}).json()
    assert [i["name"] for i in out["items"]] == ["Biscuits test", "Biscuits test Bêta"]
    lines = out["products"]["lines"]
    assert [lines[str(i["id"])]["choices"][0]["product_id"] for i in out["items"]] == [first, second]
    out = client.patch(f"{url}/items/{out['items'][1]['id']}", json={"quantity": 2}).json()
    got = out["products"]["lines"][str(out["items"][1]["id"])]["choices"][0]
    assert (got["packs"], got["sure"], got["stores"]["carrefour"]["cost"]) == (2, True, 4)


def test_R_SHOP_04_a_line_deleted_on_a_list_made_before_1_0_4_stays_deleted(client, app):
    wid = week_with(client, "2026-12-29", ("Riz test", 400, "g"), ("Ail test", 1, "pièce"))
    with app.state.db.sessions() as s:
        for i in s.scalars(select(ShoppingItem)):
            i.key, i.asked = "", ""
        s.commit()
    lines = client.get(f"/api/weeks/{wid}/shopping").json()["items"]
    client.delete(f"/api/weeks/{wid}/shopping/items/{next(i['id'] for i in lines if i['name'] == 'Ail test')}")
    assert set(items(client, wid)) == {"Riz test"}


def test_R_LAST_04_two_products_of_the_same_name_are_answered_apart(client, app):
    ids = [client.post("/api/products", json={"name": "Yaourt test", "brand": b}).json()["id"] for b in ("Un", "Deux")]
    client.put("/api/ingredients", json={"name": "Yaourt test", "product_ids": [ids[0]]})
    for p in ids:
        invoiced(app, p, "2026-10-06", "2026-11-10", "2026-12-01")
    wid = client.post("/api/weeks/by-date/2026-12-29").json()["id"]

    def proposed():
        return {x["product_id"] for x in client.get(f"/api/weeks/{wid}/shopping").json()["products"]["restock"]}

    assert proposed() == set(ids)
    client.put(f"/api/weeks/{wid}/shopping/restock/{ids[1]}", json={"left": True})
    assert proposed() == {ids[0]}
