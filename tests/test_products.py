"""Products, invoices, links with the ingredients, stores, audits."""

from __future__ import annotations

import sqlite3
import threading
import time
from datetime import UTC, datetime, timedelta
from importlib import import_module

import pytest
from sqlalchemy import select, text

from itadaki import openfoodfacts, shops
from itadaki.domain import invoice, products
from itadaki.domain.config import AppConfig
from itadaki.domain.products import Item, StoreRule
from itadaki.engine import service
from itadaki.engine.schemas import GroupsOut, ProductCardOut, ProductCardsOut
from itadaki.engine.websearch import ImageResult, WebResult
from itadaki.models import ProductRun
from tests import invoice_pdf
from tests.conftest import NOW
from tests.test_api import configure, open_week

BISCUITS, OATS, RICE, ONION, MILK = (f"20000000000{n}" for n in ("15", "22", "39", "46", "53"))


def send(client, data=None, store="carrefour"):
    pdf = data if data is not None else invoice_pdf.pdf(invoice_pdf.pages())
    return client.post(f"/api/invoices?store={store}", content=pdf, headers={"content-type": "application/pdf"})


def test_r_inv_01_an_import_waits_for_another_write_without_freezing_the_app(client, app):
    """Bug: the import wrote from the event loop. While it waited for the base, nothing else was answered, not even the
    write it waited for: 5 seconds later, « database is locked »."""
    other = sqlite3.connect(app.state.settings.db_path, isolation_level=None)
    other.execute("BEGIN IMMEDIATE")
    got = []
    importing = threading.Thread(target=lambda: got.append(send(client)))
    try:
        importing.start()
        time.sleep(0.5)  # it now waits for the base
        assert client.get("/api/health").status_code == 200
        assert importing.is_alive()  # answered meanwhile, not after
    finally:
        other.execute("ROLLBACK")
        other.close()
        importing.join(10)
    assert got[0].status_code == 200, got[0].text
    assert len(by_ean(client)) > 0


def by_ean(client):
    return {p["ean"]: p for p in client.get("/api/products").json()}


def run(client, path, **body):
    r = client.post(f"/api/products/{path}", json=body)
    assert r.status_code == 200, r.text
    for _ in range(200):
        out = client.get("/api/products/run").json()["run"]
        if out["status"] != "running":
            return out
        time.sleep(0.02)
    raise AssertionError("the run did not end")


def recipe(client, *items, name="Plat test"):
    lines = [{"name": n, "quantity": q, "unit": u} for n, q, u in items]
    r = client.post("/api/recipes", json={"name": name, "base_servings": 4, "ingredients": lines, "status": "again"})
    assert r.status_code == 200, r.text
    return r.json()


def notepad(client, *names):
    wid = open_week(client)["id"]
    for n in names:
        item = {"name": n} if isinstance(n, str) else {"name": n[0], "quantity": n[1], "unit": n[2]}
        out = client.post(f"/api/weeks/{wid}/shopping/items", json=item).json()
    return wid, out


# ---------------------------------------------------------------- R-INV-01


def test_R_INV_01_an_invoice_gives_products_and_dated_prices(client):
    out = send(client).json()
    assert (out["products"], out["created"], out["known"]) == (4, 4, False)
    p = by_ean(client)
    assert set(p) == {BISCUITS, RICE, ONION, MILK}  # neither the bags, printed twice
    assert (p[BISCUITS]["name"], p[BISCUITS]["brand"]) == ("Biscuits test", "MARQUE ALPHA")  # label on two lines
    offer = p[BISCUITS]["offers"][0]
    assert (offer["store_id"], offer["price"], offer["day"]) == ("carrefour", 2.5, "2026-11-03")
    assert p[BISCUITS]["bought"] == 2 and p[MILK]["bought"] == 0  # ordered, but missing at the shop
    assert (p[ONION]["amount"], p[ONION]["amount_unit"]) == (220, "g")  # weighed
    assert p[RICE]["bio"] is True


def test_R_INV_01_the_same_invoice_twice_changes_nothing_a_new_one_adds_a_price(client):
    send(client)
    assert send(client).json()["known"] is True
    assert len(by_ean(client)[RICE]["offers"][0]["prices"]) == 1
    later = invoice_pdf.pdf(invoice_pdf.pages(number="900000002", day="10/11/2026"))
    assert send(client, later).json()["created"] == 0
    assert [x["day"] for x in by_ean(client)[RICE]["offers"][0]["prices"]] == ["2026-11-03", "2026-11-10"]


def test_R_INV_01_an_invoice_that_does_not_add_up_is_refused_whole(client):
    r = send(client, invoice_pdf.pdf(invoice_pdf.pages(before="99.00")))
    assert r.status_code == 422 and "do not add up" in r.text
    assert send(client, b"not a pdf").status_code == 422
    assert send(client, store="nowhere").status_code == 404
    assert client.get("/api/products").json() == []


def test_R_INV_01_the_title_of_the_next_table_is_not_a_label(client):
    """Bug: « Lait test Qté Qté Prix Unit Prix Unit Remise TTC Montant »."""
    pages = invoice_pdf.pages()
    title = " " * 96 + "Qté     Qté     Prix Unit   Prix Unit   Remise TTC   Montant"
    pages[2] += [" Malgré tous les efforts de votre préparateur, un article manque.", title, pages[2][0], pages[2][1]]
    assert send(client, invoice_pdf.pdf(pages)).status_code == 200
    assert by_ean(client)[MILK]["name"] == "Lait test"


def test_R_INV_01_the_table_of_missing_articles_has_no_section(client):
    """Bug: a missing article took the last section read above, a roast of pork was in « Poisson »."""
    pages = invoice_pdf.pages()
    pages[1].insert(1, " POISSONNERIE")
    assert send(client, invoice_pdf.pdf(pages)).status_code == 200
    assert by_ean(client)[MILK]["section"] == ""


def test_R_INV_01_a_label_begun_above_its_line_is_not_given_to_the_product_before(client):
    """Bug: « Riz test BIO VILLAGE Pilons test », and the product itself was only « SELECTION »."""
    pages = invoice_pdf.pages(before="17.20")
    at = next(n for n, x in enumerate(pages[0]) if "Riz test" in x) + 1
    head = " " * 26 + "Pilons test MARQUE"
    pages[0][at:at] = ["", head, invoice_pdf.row("2000000000060", "SELECTION", 1, 1, 4.00, 4.00)]
    pages[0].insert(at + 3, " " * 26 + "1.30 kg à 3.08/kg")
    assert send(client, invoice_pdf.pdf(pages)).status_code == 200
    p = by_ean(client)
    assert (p[RICE]["name"], p[RICE]["brand"]) == ("Riz test", "BIO VILLAGE")
    split = p["2000000000060"]
    assert (split["name"], split["brand"], split["amount"]) == ("Pilons test", "MARQUE SELECTION", 1300)


def test_R_INV_01_two_packs_of_the_same_weight_on_two_lines_are_both_bought(client):
    """Bug: the second one was taken for the line printed again in the last table: the invoice was refused."""
    pages = invoice_pdf.pages(before="25.20")
    at = next(n for n, x in enumerate(pages[0]) if "Riz test" in x) + 1
    trays = [invoice_pdf.row("2000000000060", "Filets test MARQUE", 1, 1, 6.00, 6.00), " " * 26 + "0.45 kg à 13.33/kg"]
    pages[0][at:at] = [*trays, *trays]
    assert send(client, invoice_pdf.pdf(pages)).status_code == 200
    p = by_ean(client)["2000000000060"]
    assert (p["bought"], p["amount"]) == (2, 450)
    invoice_id = client.get("/api/invoices").json()["invoices"][0]["id"]
    lines = client.get(f"/api/invoices/{invoice_id}").json()["lines"]
    assert sum(x["spent"] for x in lines if x["name"] == "Filets test") == 12


@pytest.mark.parametrize(
    ("label", "expected"),
    [
        ("Dentifrice test ALPHA", ("Dentifrice test", "ALPHA")),
        ("Poisson test ASC MARQUE BETA", ("Poisson test ASC", "MARQUE BETA")),
        ("Lait test", ("Lait test", "")),
    ],
)
def test_R_INV_01_the_names_already_imported_are_repaired(label, expected):
    repair = import_module("itadaki.migrations.versions.0030_invoice_labels")
    assert repair.clean(label + repair.TITLE) == expected == invoice.split_brand(label)


@pytest.mark.parametrize(
    ("label", "expected"),
    [
        ("Comté 12 Mois AOP REFLETS DE FRANCE", ("Comté 12 Mois AOP", "REFLETS DE FRANCE")),
        ("Yaourts fraise protéiné 0% MG HIPRO", ("Yaourts fraise protéiné 0% MG", "HIPRO")),
        ("Carottes vrac", ("Carottes vrac", "")),
        ("SUCRINE", ("SUCRINE", "")),
    ],
)
def test_R_INV_01_the_brand_ends_the_label(label, expected):
    assert invoice.split_brand(label) == expected


# ---------------------------------------------------------------- R-PROD, R-FOOD, R-SCORE


def test_R_PROD_01_a_barcode_is_enough_to_add_a_product(client):
    p = client.post("/api/products", json={"ean": BISCUITS}).json()
    assert (p["name"], p["brand"], p["amount"], p["nutriscore"], p["nova"], p["green"]) == (
        "Biscuits test",
        "Marque A",
        500,
        "e",
        4,
        "d",
    )
    assert [o["store_id"] for o in p["offers"]] == ["carrefour"]  # seen there, no price yet
    assert client.post("/api/products", json={"ean": BISCUITS}).status_code == 409
    assert client.post("/api/products", json={"ean": "2000000000016"}).status_code == 422  # wrong last digit
    assert client.post("/api/products", json={"ean": ONION}).status_code == 422  # unknown, no name
    assert client.post("/api/products", json={"name": "Tomates du marché"}).status_code == 200


def test_R_FOOD_01_scores_complete_a_product_without_changing_what_is_written(client, app, box):
    send(client)
    app.state.food_tick()
    p = by_ean(client)
    assert p[BISCUITS]["brand"] == "MARQUE ALPHA" and p[BISCUITS]["nutriscore"] == "e"
    assert p[BISCUITS]["amount"] == 500 and p[ONION]["amount"] == 220
    asked = len(box.food.asked)
    app.state.food_tick()
    assert len(box.food.asked) == asked  # read, or not known there: not asked again before a month


def test_R_FOOD_01_open_food_facts_is_left_alone_for_ten_minutes_when_it_says_so(client, app, box):
    send(client)

    def busy(ean):
        box.food.asked.append(ean)
        raise openfoodfacts.Busy("HTTP 429")

    box.food.product = busy
    app.state.food_tick()
    app.state.food_tick()
    assert len(box.food.asked) == 1
    app.state.clock = lambda: NOW + timedelta(minutes=11)
    app.state.food_tick()
    assert len(box.food.asked) == 2


@pytest.mark.parametrize(
    ("nutriscore", "nova", "expected"), [("a", 1, "a"), ("a", 4, "b"), ("e", 4, "e"), ("c", None, "c"), ("", 4, "")]
)
def test_R_SCORE_01_ultra_processed_is_one_letter_lower(nutriscore, nova, expected):
    assert products.health(nutriscore, nova) == expected


def test_R_PROD_02_a_product_has_several_stores_and_dated_prices(client):
    p = client.post("/api/products", json={"ean": RICE}).json()
    url = f"/api/products/{p['id']}/offers"
    client.put(f"{url}/carrefour", json={"price": 3.0, "day": "2026-12-01"})
    client.put(f"{url}/intermarche", json={"price": 2.6})
    out = client.put(f"{url}/carrefour", json={"price": 2.8, "day": "2026-11-01"}).json()  # an older one, typed later
    offers = {o["store_id"]: o for o in out["offers"]}
    assert (offers["carrefour"]["price"], len(offers["carrefour"]["prices"])) == (3.0, 2)
    assert offers["intermarche"]["day"] == "2026-12-21"
    assert offers["intermarche"]["per_unit"] == {"price": 2.6, "unit": "kg"}
    assert client.put(f"{url}/carrefour", json={"price": 1, "day": "2027-01-01"}).status_code == 422
    assert client.put(f"{url}/nowhere", json={"price": 1}).status_code == 404


def test_R_PROD_02_the_price_is_read_on_the_page_of_the_store(client, box):
    p = client.post("/api/products", json={"ean": RICE}).json()
    good, other = "https://lafourche.fr/products/riz", "https://lafourche.fr/products/autre"
    box.pages = {good: shops.Found(good, "Riz test", ean=RICE, price=4.2), other: shops.Found(other, "X", ean=OATS)}
    out = client.put(f"/api/products/{p['id']}/offers/lafourche", json={"url": good}).json()
    offer = next(o for o in out["offers"] if o["store_id"] == "lafourche")
    assert (offer["price"], offer["prices"][0]["source"]) == (4.2, "page")
    assert client.put(f"/api/products/{p['id']}/offers/lafourche", json={"url": other}).status_code == 409


def test_a_page_of_a_store_is_read_from_its_structured_data():
    html = """<script type="application/ld+json">{"@type":"Product","name":"Riz test 1 kg","gtin13":"2000000000039",
    "brand":{"name":"Marque A"},"image":["/riz.jpg"],"offers":{"price":"4,20","priceCurrency":"EUR"}}</script>"""
    assert shops.read_page("https://x.test", html) == shops.Found(
        "https://x.test", "Riz test 1 kg", "Marque A", RICE, 4.2, "https://x.test/riz.jpg"
    )
    assert shops.read_page("https://x.test", "<p>rien</p>") is None


# ---------------------------------------------------------------- R-PHOTO-05

PAGE = "https://lafourche.fr/products/biscuits"
PICTURE = "https://pictures.example.test/biscuits.png"


def files(app):
    return sorted(x.name for x in (app.state.settings.data_dir / "photos").glob("*"))


def test_R_PHOTO_05_the_page_of_a_store_gives_the_missing_photo(client, app, box):
    p = client.post("/api/products", json={"ean": BISCUITS}).json()  # Open Food Facts has no photo of it
    assert (p["image"], p["photo_url"]) == ("", "")
    box.pages = {PAGE: shops.Found(PAGE, "Biscuits test", ean=BISCUITS, price=2, image=PICTURE)}
    out = client.post(f"/api/products/{p['id']}/links", json={"url": PAGE}).json()
    assert client.get(out["photo_url"]).status_code == 200
    client.delete(f"/api/products/{p['id']}")
    assert files(app) == []


def test_R_PHOTO_05_a_product_found_at_a_store_takes_its_photo(client, box):
    p = client.post("/api/products", json={"ean": BISCUITS}).json()
    box.web.search = lambda q: [WebResult("Biscuits test", PAGE, "")]
    box.pages = {PAGE: shops.Found(PAGE, "Biscuits test", ean=BISCUITS, image=PICTURE)}
    out = client.post(f"/api/products/{p['id']}/offers/lafourche/find").json()
    assert out["product"]["photo_url"].startswith("/api/photos/")


def test_R_PHOTO_05_the_photo_of_a_store_never_replaces_one_nor_blocks_the_link(client, app, box):
    rice = client.post("/api/products", json={"ean": RICE}).json()  # has its photo
    box.pages = {PAGE: shops.Found(PAGE, "Riz test", image=PICTURE)}
    assert client.post(f"/api/products/{rice['id']}/links", json={"url": PAGE}).json()["photo_url"] == ""

    def refused(url):
        raise ConnectionError("refused")

    box.web.picture = refused
    p = client.post("/api/products", json={"ean": BISCUITS}).json()
    out = client.post(f"/api/products/{p['id']}/links", json={"url": PAGE})
    assert (out.status_code, out.json()["photo_url"], files(app)) == (200, "", [])


def test_R_PHOTO_05_the_photo_chosen_by_hand_wins_until_removed(client, app, box):
    p = client.post("/api/products", json={"ean": RICE}).json()
    path = f"/api/products/{p['id']}/photo"
    data, _ = box.web.picture(PICTURE)
    first = client.put(path, content=data, headers={"content-type": "image/png"}).json()
    second = client.put(path, content=data, headers={"content-type": "image/png"}).json()
    assert first["photo_url"] != second["photo_url"] and len(files(app)) == 1
    assert client.put(path, content=b"text", headers={"content-type": "image/png"}).status_code == 415
    out = client.delete(path).json()
    assert (out["photo_url"], out["image"]) == ("", p["image"]) and files(app) == []


def test_R_PHOTO_05_photos_are_looked_for_at_the_stores_then_on_the_internet(client, box, monkeypatch):
    p = client.post("/api/products", json={"ean": RICE}).json()
    path = f"/api/products/{p['id']}/photo-search"
    assert client.get(path, params={"q": "Riz test"}).status_code == 409  # neither store page nor search provider
    box.pages = {PAGE: shops.Found(PAGE, "Riz test", image=PICTURE)}
    client.post(f"/api/products/{p['id']}/links", json={"url": PAGE})
    assert [x["url"] for x in client.get(path, params={"q": "Riz test"}).json()] == [PICTURE]
    asked = []

    def find(query):
        asked.append(query)
        return [ImageResult("https://t.example.test/2", "https://t.example.test/2"), ImageResult(PICTURE, PICTURE)]

    monkeypatch.setattr(service, "make_image_search", lambda cfg, secrets: find)
    out = client.get(path, params={"q": "Marque A Riz test"}).json()
    assert [x["url"] for x in out] == [PICTURE, "https://t.example.test/2"]
    assert asked == ["Marque A Riz test"]  # not « recette », as for a dish


def test_R_FOOD_01_hygiene_and_household_products_are_asked_too(monkeypatch):
    asked = []

    def get(self, url, params):
        asked.append(params["product_type"])
        return {"status": 1, "product": {"product_name": "Savon test", "nutriscore_grade": "not-applicable"}}

    monkeypatch.setattr(openfoodfacts.OpenFoodFacts, "_get", get)
    out = openfoodfacts.OpenFoodFacts().product(RICE)
    assert (asked, out["name"], out["nutriscore"]) == (["all"], "Savon test", "")


# ---------------------------------------------------------------- R-PACK-01


@pytest.mark.parametrize(
    ("need", "pack", "weights", "expected"),
    [
        ((50, "cl"), (1, "l"), {}, (1, True)),  # 2 × 25 cl of milk = one bottle
        ((1.2, "kg"), (500, "g"), {}, (3, True)),
        ((510, "g"), (500, "g"), {}, (1, True)),  # up to 10 % short
        ((3, "pièce"), (500, "g"), {"pièce": 200.0}, (2, True)),
        ((3, "pièce"), (500, "g"), {}, (1, False)),
        ((8, "pièce"), (6, "pièce"), {}, (2, True)),
        ((400, "g"), (6, "pièce"), {"pièce": 60.0}, (2, True)),
        ((4, "c. à s."), (25, "cl"), {}, (1, True)),
        ((None, "2 pièce + 600 g"), (500, "g"), {"pièce": 100.0}, (2, True)),
        ((None, ""), (500, "g"), {}, (1, False)),
        ((200, "g"), (None, ""), {}, (1, False)),
        ((37.5, "cl"), (100, "g"), {"l": 20.0}, (1, True)),  # stock from cubes: 7.5 g of them
        ((12, "l"), (100, "g"), {"l": 20.0}, (3, True)),
        ((150, "cl"), (1, "l"), {"l": 20.0}, (2, True)),  # stock sold liquid
    ],
)
def test_R_PACK_01_packs_to_buy(need, pack, weights, expected):
    out = products.packs(*need, *pack, weights, 10)
    assert (out.count, out.sure) == expected


@pytest.mark.parametrize(("missing", "expected"), [(0, 2), (1, 2), (2, 1), (50, 1)])
def test_R_PACK_01_what_may_be_missing_is_set(missing, expected):
    assert products.packs(510, "g", 500, "g", {}, missing).count == expected


def test_R_PACK_01_the_list_follows_the_administration(client):
    rice = client.post("/api/products", json={"name": "Riz", "amount": 500, "amount_unit": "g"}).json()
    client.put("/api/ingredients", json={"name": "Riz", "product_ids": [rice["id"]]})
    wid, out = notepad(client, ("Riz", 540, "g"))

    def packs():
        products = client.get(f"/api/weeks/{wid}/shopping").json()["products"]
        return products["lines"][str(out["items"][0]["id"])]["choices"][0]["packs"]

    assert packs() == 1
    configure(client, pack_missing=5)
    assert packs() == 2


@pytest.mark.parametrize(
    ("name", "need", "pack", "expected"),
    [
        ("Bouillon de légumes", (37.5, "cl"), (100, "g"), 1),  # once 4 boxes of cubes
        ("Fond de veau", (50, "cl"), (100, "g"), 1),
        ("Bouillon de légumes", (150, "cl"), (1, "l"), 2),
        ("Bouillon de légumes", (4, "cube"), (100, "g"), 1),
        ("Crème", (40, "cl"), (100, "g"), 4),  # anything else: one millilitre counts as one gram
    ],
)
def test_R_PACK_01_stock_is_made_from_a_little_powder(client, name, need, pack, expected):
    p = client.post("/api/products", json={"name": name, "amount": pack[0], "amount_unit": pack[1]}).json()
    client.put("/api/ingredients", json={"name": name, "product_ids": [p["id"]]})
    wid, out = notepad(client, (name, *need))
    lines = client.get(f"/api/weeks/{wid}/shopping").json()["products"]["lines"]
    assert lines[str(out["items"][0]["id"])]["choices"][0]["packs"] == expected


# ---------------------------------------------------------------- R-LINK-01


def test_R_LINK_01_the_ai_fills_what_is_empty_the_user_has_the_last_word(client):
    send(client)
    recipe(client, ("Riz", 300, "g"), ("Oignon jaune", 2, "pièce"), ("Eau", 1, "l"))
    out = run(client, "link")
    assert (out["status"], out["total"], out["found"]) == ("done", 3, 2)
    items = {i["name"]: i for i in client.get("/api/ingredients").json()}
    p = by_ean(client)
    assert items["Riz"]["products"] == [{"id": p[RICE]["id"], "chosen_by": "ai"}]
    assert items["Oignon jaune"]["weights"] == {"pièce": 100}
    assert items["Eau"]["ignored"] is True
    client.put("/api/ingredients", json={"name": "Riz", "product_ids": [p[MILK]["id"]]})
    assert run(client, "link")["total"] == 0  # nothing left to choose
    items = {i["name"]: i for i in client.get("/api/ingredients").json()}
    assert items["Riz"]["products"] == [{"id": p[MILK]["id"], "chosen_by": "user"}]


def test_R_LINK_01_what_is_not_in_the_base_is_looked_for_in_the_stores(client):
    recipe(client, ("Riz", 300, "g"))
    assert run(client, "link")["found"] == 1
    p = by_ean(client)[RICE]
    assert (p["source"], p["status"], p["ingredients"]) == ("ai", "", ["riz"])


def test_R_LINK_01_a_rejected_product_is_no_longer_used(client):
    recipe(client, ("Riz", 300, "g"))
    run(client, "link")
    p = by_ean(client)[RICE]
    client.put(f"/api/products/{p['id']}", json={**p, "status": "rejected", "reject_reason": "goût"})
    wid, out = notepad(client, "Riz")
    assert out["products"]["lines"][str(out["items"][0]["id"])]["choices"] == []
    assert run(client, "link", week_id=wid)["found"] == 0  # nor proposed again


# ---------------------------------------------------------------- R-ORDER-01


def test_R_ORDER_01_two_orders_only_when_worth_it():
    a, b = StoreRule("a", fee=2), StoreRule("b", fee=3)
    costs = {1: {"a": 10.0, "b": 4.0}, 2: {"a": 5.0, "b": 9.0}, 3: {"a": 8.0}}
    out = products.compare(costs, [a, b], 1)
    assert (out["best"].stores, out["best"].total) == (["a"], 25)
    assert (out["two"].lines, out["two"].total, out["saving"]) == ({1: "b", 2: "a", 3: "a"}, 22, 3)
    assert products.compare(costs, [a, b], 10)["two"] is None  # saves too little
    assert products.compare(costs, [a, StoreRule("b", min_order=30)], 1)["two"] is None  # smallest order not reached
    more = products.compare({**costs, 4: {"b": 6.0}}, [a, b], 10)
    assert (more["more"], more["two"].stores) == (1, ["a", "b"])  # sold only there
    assert products.compare({}, [a, b], 1) is None


def test_R_ORDER_01_the_shopping_list_says_what_each_store_costs(client):
    a = client.post("/api/products", json={"ean": RICE}).json()
    b = client.post("/api/products", json={"name": "Riz bio", "amount": 500, "amount_unit": "g"}).json()
    client.put(f"/api/products/{a['id']}/offers/carrefour", json={"price": 3})
    client.put(f"/api/products/{b['id']}/offers/lafourche", json={"price": 1})
    client.put("/api/ingredients", json={"name": "Riz", "product_ids": [a["id"], b["id"]]})
    _, out = notepad(client, ("Riz", 1.4, "kg"), "Piles")
    view = out["products"]
    first, second = view["lines"][str(out["items"][0]["id"])]["choices"]
    assert (first["packs"], first["stores"]["carrefour"]["cost"]) == (2, 6)
    assert (second["packs"], second["stores"]["lafourche"]["cost"]) == (3, 3)
    assert view["missing"] == 1  # the batteries
    assert (view["plan"]["best"]["stores"], view["plan"]["best"]["total"]) == (["lafourche"], 3)


# ---------------------------------------------------------------- R-CHECK-01

WANTED = Item("Sauce soja salée", "Suzi Wan", OATS, 250, "ml")


@pytest.mark.parametrize(
    ("found", "verdict"),
    [
        (Item("tout autre nom", ean=OATS), "same"),
        (Item("Sauce soja salée Suzi Wan", amount=250, unit="ml"), "equivalent"),
        (Item("Sauce soja salée Kikko", amount=25, unit="cl"), "equivalent"),
        (Item("Sauce soja salée Suzi Wan"), "unsure"),  # pack not known
        (Item("Sauce soja salée Suzi Wan", amount=1, unit="l"), "wrong"),
        (Item("Bolognaise végétale", amount=250, unit="ml"), "wrong"),
    ],
)
def test_R_CHECK_01_the_product_found_is_controlled(found, verdict):
    assert products.check(WANTED, found).verdict == verdict


def test_R_CHECK_01_bio_is_not_lost():
    assert products.check(Item("Riz long bio"), Item("Riz long")).verdict == "wrong"


def test_R_CHECK_01_a_wrong_product_makes_the_search_go_further():
    asked = []

    def search(query):
        asked.append(query)
        ean = OATS if len(asked) == 3 else ONION
        name = "Sauce soja salée" if len(asked) == 3 else "Sauce tomate"
        return [
            WebResult(name, f"https://www.carrefour.fr/p/produit-{ean}", ""),
            WebResult(name, f"https://ailleurs.test/{OATS}", ""),  # not this store
        ]

    out = shops.find(AppConfig().store("carrefour"), WANTED, search, lambda url: None)
    assert out["match"].ean == OATS and out["tried"] == 3
    assert asked[0] == f"{OATS} site:carrefour.fr"
    # Never found: nothing is passed off as the product.
    out = shops.find(
        AppConfig().store("carrefour"),
        WANTED,
        lambda q: [WebResult("Sauce tomate", f"https://www.carrefour.fr/p/x-{ONION}", "")],
        lambda url: None,
    )
    assert out == {"match": None, "close": [], "tried": 4}


def test_R_CHECK_01_only_the_same_product_is_saved(client, box):
    p = client.post("/api/products", json={"ean": RICE}).json()
    good = "https://lafourche.fr/products/riz"
    box.web.search = lambda q: [WebResult("Riz test 1 kg", good, "")]
    path = f"/api/products/{p['id']}/offers/lafourche/find"
    out = client.post(path).json()
    assert (out["found"], out["close"][0]["verdict"]) == (False, "equivalent")
    assert all(o["store_id"] != "lafourche" for o in out["product"]["offers"])
    box.pages = {good: shops.Found(good, "Riz test", ean=RICE, price=4.2)}
    out = client.post(path).json()
    offer = next(o for o in out["product"]["offers"] if o["store_id"] == "lafourche")
    assert out["found"] is True and (offer["url"], offer["price"]) == (good, 4.2)


def test_R_CHECK_01_the_pack_is_read_at_the_end_of_the_title():
    """Bug: « … : la barquette - 1 l à Prix Carrefour » lost its pack, and passed for a possible product."""

    def search(query):
        titles = {ONION: "Sauce soja salée SUZI WAN : la bouteille - 1 l", RICE: "Sauce soja salée SUZI WAN - 250ml"}
        return [
            WebResult(f"{t} à Prix Carrefour", f"https://www.carrefour.fr/p/sauce-{e}?t=1", "")
            for e, t in titles.items()
        ]

    out = shops.find(AppConfig().store("carrefour"), WANTED, search, lambda url: None)
    assert [(f.ean, v.verdict) for f, v in out["close"]] == [(RICE, "equivalent")]


# ---------------------------------------------------------------- R-CHECK-02, R-CART-05


@pytest.mark.parametrize(
    ("wanted", "found", "same"),
    [
        (Item("Cordon Bleu", "Dodo", "", 200, "g"), Item("Cordon bleu DODO", "DODO", "", 400, "g"), True),
        (Item("Bio thym", "Maison Bio"), Item("Thym Bio MAISON BIO", "MAISON BIO", "", 15, "g"), True),
        (Item("Haché 5% MG", "Dodo", "", 500, "g"), Item("Haché 5% MG", "DODO", "", 0.8, "kg"), True),
        (Item("Haché 5% MG", "Dodo", "", 500, "g"), Item("Haché 15% MG", "DODO", "", 500, "g"), False),
        (Item("Romarin bio", "Dodo", "", 80, "g"), Item("Infusion Romarin Bio", "DODO", "", 80, "g"), False),
        (Item("Beurre sans sel", "Dodo", "", 250, "g"), Item("Beurre avec sel", "DODO", "", 250, "g"), False),
        (Item("Lait, entier", "Dodo", "", 1, "l"), Item("Lait, écrémé", "DODO", "", 1, "l"), False),
        (Item("Lait bio", "Dodo", "", 1, "l"), Item("Lait", "DODO", "", 1, "l"), False),
        (Item("Riz", "Dodo", "", 1, "kg"), Item("Riz", "Autre", "", 1, "kg"), False),
        (Item("Riz", "", "", 1, "kg"), Item("Riz", "", "", 1, "kg"), False),  # brand not known
        (Item("Sel fin", "Dodo", "", 125, "g"), Item("Sel fin", "DODO", "", 500, "g"), False),  # over twice
        (Item("Sel fin", "Dodo", "", 125, "g"), Item("Sel fin", "DODO"), False),  # pack not known
    ],
)
def test_R_CHECK_02_only_the_size_of_the_pack_may_change(wanted, found, same):
    auto, _ = products.choose(wanted, [], [products.Shown(found)])
    assert (auto is not None) == same


def test_R_CHECK_02_the_closest_pack_is_taken_and_a_doubt_is_left_to_the_user():
    def packs(*sizes):
        return [products.Shown(Item("Riz rond", "DODO", "", n, "g")) for n in sizes]

    assert products.choose(Item("Riz rond", "Dodo", "", 500, "g"), [], packs(900, 450, 800))[0] == 1
    assert products.choose(Item("Riz rond", "Dodo"), [], packs(500))[0] == 0
    assert products.choose(Item("Riz rond", "Dodo"), [], packs(500, 1000))[0] is None


def test_R_CART_05_three_choices_the_ones_already_bought_first():
    shown = [
        products.Shown(Item("Boisson soja", "A")),
        products.Shown(Item("Boisson riz coco", "A")),
        products.Shown(Item("Lait de coco", "B")),
        products.Shown(Item("Crème de coco", "C"), bought=True),
        products.Shown(Item("Lait de coco léger", "D")),
    ]
    assert products.choose(Item("Lait de Coco", "Dodo"), [], shown) == (None, [3, 2, 4])
    # The name written on the list counts too.
    assert products.choose(Item("Colin MSC", "Dodo"), ["Poisson pané"], [products.Shown(Item("Poissons panés"))])[
        1
    ] == [0]


OTHER_PACK = {"ean": MILK, "name": "Riz rond DODO", "brand": "DODO", "size": "400g", "price": 2.5}


def rice_to_buy(client):
    old = client.post(
        "/api/products", json={"name": "Riz rond", "brand": "Dodo", "amount": 200, "amount_unit": "g"}
    ).json()
    client.put("/api/ingredients", json={"name": "Riz", "product_ids": [old["id"]]})
    wid, out = notepad(client, ("Riz", 400, "g"))
    body = {"store_id": "carrefour", "product_id": old["id"], "item_ids": [out["items"][0]["id"]]}
    return old, f"/api/weeks/{wid}/shopping", body


def test_R_CART_05_the_packs_follow_the_size_found(client):
    _, path, body = rice_to_buy(client)
    line = str(body["item_ids"][0])
    assert client.get(path).json()["products"]["lines"][line]["choices"][0]["packs"] == 2
    out = client.post(f"{path}/match", json={**body, "found": [{**OTHER_PACK, "ean": ONION, "size": ""}, OTHER_PACK]})
    assert out.status_code == 200, out.text
    assert out.json()["auto"] == {"ean": MILK, "amount": 400, "amount_unit": "g", "packs": 1, "sure": True}
    assert [c["ean"] for c in out.json()["choices"]] == [ONION, MILK]
    assert MILK not in by_ean(client)  # nothing is saved


def test_R_CART_05_a_product_refused_in_itadaki_is_not_proposed(client):
    _, path, body = rice_to_buy(client)
    client.post("/api/products", json={"name": "Riz", "ean": MILK, "status": "rejected"})
    out = client.post(f"{path}/match", json={**body, "found": [OTHER_PACK]}).json()
    assert out == {"auto": None, "choices": []}


def test_R_CART_06_the_choice_is_kept_for_the_next_weeks(client):
    old, path, body = rice_to_buy(client)
    url = f"https://www.carrefour.fr/p/riz-{MILK}"
    out = client.post(f"{path}/choice", json={**body, "found": {**OTHER_PACK, "url": url}})
    assert out.status_code == 200, out.text
    p = by_ean(client)[MILK]
    assert (p["name"], p["brand"], p["amount"], p["amount_unit"]) == ("Riz rond", "DODO", 400, "g")
    assert (p["offers"][0]["store_id"], p["offers"][0]["url"], p["offers"][0]["price"]) == ("carrefour", url, 2.5)
    choices = client.get(path).json()["products"]["lines"][str(body["item_ids"][0])]["choices"]
    assert [(c["product_id"], c["packs"]) for c in choices] == [(p["id"], 1), (old["id"], 2)]
    # Again: the same product, not a second one.
    assert client.post(f"{path}/choice", json={**body, "found": {**OTHER_PACK, "url": url}}).status_code == 200
    assert len(client.get("/api/products").json()) == 2


@pytest.mark.parametrize(
    ("change", "status"),
    [
        ({"found": {**OTHER_PACK, "ean": "2000000000054"}}, 422),
        ({"found": {**OTHER_PACK, "url": "https://ailleurs.test/p/1"}}, 422),
        ({"found": OTHER_PACK, "item_ids": [999]}, 404),
        ({"found": OTHER_PACK, "store_id": "inconnu"}, 404),
    ],
)
def test_R_CART_06_a_wrong_choice_changes_nothing(client, change, status):
    _, path, body = rice_to_buy(client)
    assert client.post(f"{path}/choice", json={**body, **change}).status_code == status
    assert len(client.get("/api/products").json()) == 1


def test_R_CART_05_a_read_token_compares_but_keeps_nothing(client, app):
    _, path, body = rice_to_buy(client)
    token = client.post("/api/tokens", json={"name": "lecture", "scope": "read"}).json()["token"]
    client.cookies.clear()
    auth = {"authorization": f"Bearer {token}"}
    assert client.post(f"{path}/match", json={**body, "found": [OTHER_PACK]}, headers=auth).status_code == 200
    assert client.post(f"{path}/choice", json={**body, "found": OTHER_PACK}, headers=auth).status_code == 403


def test_R_PROD_02_the_address_says_which_store_it_is(client, box):
    p = client.post("/api/products", json={"ean": RICE}).json()

    def add(url):
        return client.post(f"/api/products/{p['id']}/links", json={"url": url})

    out = add("https://www.intermarche.com/produit/riz/1").json()
    assert [o["url"] for o in out["offers"] if o["store_id"] == "intermarche"] == [
        "https://www.intermarche.com/produit/riz/1"
    ]
    assert not [o for o in out["offers"] if o["store_id"] == "carrefour" and o["url"]]
    for stranger in ("https://shop.example.test/riz", "https://www.carrefour.fr.example.test/riz"):
        assert add(stranger).status_code == 422
    assert add("not an address").status_code == 422


def test_a_search_that_is_down_is_not_a_product_not_found(client, box):
    """Bug: « nothing right found after 4 searches » while the search provider refused every call."""

    def down(query):
        raise ConnectionError("refused")

    box.web.search = down
    p = client.post("/api/products", json={"ean": RICE}).json()
    r = client.post(f"/api/products/{p['id']}/offers/carrefour/find")
    assert (r.status_code, r.json()["detail"]) == (502, "the internet search does not answer")


# ---------------------------------------------------------------- R-AUDIT-01, R-COMPO-01


def test_R_AUDIT_01_a_better_product_is_advised_then_takes_the_place(client, box):
    old = client.post("/api/products", json={"ean": BISCUITS}).json()
    client.put("/api/ingredients", json={"name": "Biscuits", "product_ids": [old["id"]]})
    out = run(client, "audit")
    assert (out["total"], out["found"]) == (1, 1)
    sent = next(p for t, p in box.llm.calls if t == "product_audit")
    assert sent["product"]["composition"].startswith("Sucre")  # R-COMPO-01: the AI reads it
    audit = client.get("/api/products/audits").json()[0]
    assert (audit["verdict"], audit["candidates"][0]["ean"], audit["candidates"][0]["stores"]) == (
        "replace",
        OATS,
        ["lafourche"],
    )
    assert audit["points"][0]["good"] is False
    new = client.post(f"/api/products/audits/{audit['id']}/decision", json={"ean": OATS}).json()
    assert (new["status"], new["ingredients"]) == ("approved", ["biscuit"])
    _, out = notepad(client, "Biscuits")
    choices = out["products"]["lines"][str(out["items"][0]["id"])]["choices"]
    assert [c["product_id"] for c in choices] == [new["id"], old["id"]]  # the old one stays as a spare
    assert client.get("/api/products/audits").json()[0]["decision"] == "replaced"


def test_R_AUDIT_01_a_product_kept_is_approved(client):
    for ean in (BISCUITS, RICE):
        client.post("/api/products", json={"ean": ean})
    run(client, "audit", product_id=by_ean(client)[RICE]["id"])
    audit = client.get("/api/products/audits").json()[0]
    assert (audit["verdict"], audit["candidates"]) == ("keep", [])  # nothing better than the best
    client.post(f"/api/products/audits/{audit['id']}/decision", json={})
    assert by_ean(client)[RICE]["status"] == "approved"
    run(client, "audit")
    assert len(client.get("/api/products/audits").json()) == 2  # one line a product, its last audit


def test_R_AUDIT_01_the_size_of_an_audit_is_set(client):
    for ean in (BISCUITS, RICE):
        client.post("/api/products", json={"ean": ean})
    configure(client, audit_products=1)
    assert run(client, "audit")["total"] == 1
    assert run(client, "audit")["total"] == 1  # the next one, never audited
    assert len(client.get("/api/products/audits").json()) == 2


def test_R_AUDIT_01_a_product_never_seen_by_open_food_facts_is_not_judged(client):
    send(client)
    onion = by_ean(client)[ONION]
    out = run(client, "audit", product_id=onion["id"])
    assert (out["status"], out["error"]) == ("failed", "Open Food Facts does not know this product")
    assert client.get("/api/products/audits").json() == []


def test_products_are_looked_for_by_name_or_barcode(client):
    client.post("/api/products", json={"ean": RICE})
    out = client.get("/api/products/find", params={"q": "riz"}).json()
    assert out[0]["ean"] == RICE and out[0]["product_id"] is not None
    assert client.get("/api/products/find", params={"q": OATS}).json()[0]["stores"] == ["lafourche"]


def test_a_former_configuration_receives_the_stores():
    assert [s.id for s in AppConfig.model_validate({"city": "X"}).stores] == ["carrefour", "intermarche", "lafourche"]


# ---------------------------------------------------------------- R-PROD-03, R-CLEAN-01


@pytest.mark.parametrize(
    ("text", "expected"),
    [("boisson", "Boissons"), ("EPICERIE", "Épicerie"), (" Boissons ", "Boissons"), ("Frais", ""), ("", "")],
)
def test_R_PROD_03_an_aisle_is_one_of_the_list(text, expected):
    assert products.aisle(text, AppConfig().shopping_categories) == expected


def test_R_PROD_03_the_aisle_of_a_product_is_never_free_text(client):
    body = {"name": "Jus test", "section": "boisson"}
    p = client.post("/api/products", json=body).json()
    assert p["section"] == "Boissons"
    r = client.put(f"/api/products/{p['id']}", json={**body, "section": "Rayon inventé"})
    assert r.status_code == 422 and "aisle" in r.text


def test_R_PROD_03_a_section_out_of_the_list_comes_back_when_it_joins_it(client):
    send(client)
    onion = by_ean(client)[ONION]
    assert onion["section"] == ""  # « Fruits et légumes »: two aisles here
    client.put(f"/api/products/{onion['id']}", json={"name": "Oignon", "ean": ONION, "section": ""})
    configure(client, shopping_categories=["Fruits et légumes", "Épicerie"])
    assert by_ean(client)[ONION]["section"] == "Fruits et légumes"


def test_R_INV_01_a_better_invoice_gives_the_aisle_that_was_missing(client):
    send(client)
    assert by_ean(client)[MILK]["section"] == ""
    pages = invoice_pdf.pages(number="900000002", before="14.30")
    pages[0].insert(-2, " BOISSONS")
    pages[0].insert(-2, invoice_pdf.row(MILK, "Lait test", 1, 1, 1.10, 1.10))
    assert send(client, invoice_pdf.pdf(pages)).status_code == 200
    assert by_ean(client)[MILK]["section"] == "Boissons"


def test_R_CLEAN_01_corrections_are_proposed_then_accepted_or_refused(client, box):
    send(client)
    p = by_ean(client)
    client.put(f"/api/products/{p[MILK]['id']}", json={"name": "Lait test vrac", "ean": MILK, "status": "rejected"})
    assert sum(x["to_review"] for x in client.get("/api/products").json()) == 3  # never a rejected one
    out = run(client, "review")
    assert (out["status"], out["total"], out["done"], out["found"]) == ("done", 3, 3, 1)
    p = by_ean(client)
    assert p[ONION]["name"] == "Oignon Jaune vrac"  # nothing changes without the user
    review = p[ONION]["review"]
    assert (review["changed"], review["new"]["name"], review["new"]["section"]) == (True, "Oignon Jaune", "Fruits")
    assert review["new"]["amount"] == 220 and review["reason"]
    assert p[RICE]["review"] is None and p[MILK]["review"] is None
    sent = next(x for t, x in box.llm.calls if t == "product_review")
    assert next(x for x in sent["products"] if "Oignon" in x["name"])["store_aisle"] == "Fruits et légumes"
    # Read once: not asked again until something changes on the card.
    assert client.post("/api/products/review").status_code == 409
    ids = [x["id"] for x in p.values()]
    assert client.post("/api/products/review/decision", json={"product_ids": ids, "accept": True}).json()["count"] == 1
    p = by_ean(client)
    assert (p[ONION]["name"], p[ONION]["section"], p[ONION]["review"]) == ("Oignon Jaune", "Fruits", None)
    assert p[ONION]["status"] == ""  # corrected is not approved
    client.put(f"/api/products/{p[ONION]['id']}", json={"name": "Oignon rose vrac", "ean": ONION, "section": "Fruits"})
    run(client, "review")
    body = {"product_ids": [p[ONION]["id"]], "accept": False}
    assert client.post("/api/products/review/decision", json=body).json()["count"] == 1
    onion = by_ean(client)[ONION]
    assert (onion["name"], onion["review"]) == ("Oignon rose vrac", None)


def test_R_CLEAN_01_a_card_changed_by_hand_loses_its_proposal(client):
    send(client)
    run(client, "review")
    onion = by_ean(client)[ONION]
    client.put(f"/api/products/{onion['id']}", json={"name": "Oignon rose", "ean": ONION, "section": "Légumes"})
    assert by_ean(client)[ONION]["review"] is None
    assert sum(x["to_review"] for x in client.get("/api/products").json()) == 1


def test_R_CLEAN_01_an_answer_never_empties_a_card_nor_leaves_the_lists(client, box, monkeypatch):
    p = client.post("/api/products", json={"name": "Jus", "brand": "Marque A", "section": "Boissons"}).json()
    card = {"id": f"p{p['id']}", "ok": False, "name": "JUS", "brand": " ", "aisle": "Bar", "amount": 3}
    answer = ProductCardsOut(products=[ProductCardOut(**card, amount_unit="seau", reason="Code-barres douteux.")])
    groups = GroupsOut(products=[])
    monkeypatch.setattr(box.llm, "structured", lambda task, **_: groups if task == "product_groups" else answer)
    run(client, "review")
    review = client.get(f"/api/products/{p['id']}").json()["review"]
    assert (review["changed"], review["reason"]) == (False, "Code-barres douteux.")  # to be looked at by hand


def test_R_CLEAN_01_the_start_of_a_name_is_looked_for_on_the_product_before(client, box):
    pages = invoice_pdf.pages(before="17.20")
    at = next(n for n, x in enumerate(pages[0]) if "Riz test" in x) + 1
    pages[0].insert(at, invoice_pdf.row("2000000000060", "SELECTION", 1, 1, 4.00, 4.00))
    assert send(client, invoice_pdf.pdf(pages)).status_code == 200
    run(client, "review")
    sent = next(x for t, x in box.llm.calls if t == "product_review")["products"]
    assert next(x for x in sent if x["name"] == "SELECTION")["before_on_invoice"] == "Riz test BIO VILLAGE"
    assert sum("before_on_invoice" in x for x in sent) == 1


def test_R_INV_01_the_sections_already_wrong_are_emptied(client, app):
    send(client)
    p = by_ean(client)
    client.put(f"/api/products/{p[MILK]['id']}", json={"name": "Lait test", "ean": MILK, "section": "Poisson"})
    repair = import_module("itadaki.migrations.versions.0031_product_review")
    with app.state.db.sessions() as db, db.begin():
        db.execute(text(repair.WRONG_SECTION))
    after = by_ean(client)
    assert (after[MILK]["section"], after[RICE]["section"]) == ("", "Épicerie")


def test_R_PROD_04_several_products_are_judged_at_once(client):
    ids = [client.post("/api/products", json={"name": f"Produit {n}"}).json()["id"] for n in range(3)]

    def judge(which, status):
        return client.put("/api/products/status", json={"ids": which, "status": status})

    def seen():
        rows = {p["id"]: p for p in client.get("/api/products").json()}
        return [rows[i]["status"] for i in ids]

    assert judge(ids[:2], "approved").json() == {"changed": 2}
    assert seen() == ["approved", "approved", ""]
    assert judge([ids[0], 999], "rejected").status_code == 404  # all or nothing
    assert seen() == ["approved", "approved", ""]
    one = next(p for p in client.get("/api/products").json() if p["id"] == ids[1])
    client.put(f"/api/products/{ids[1]}", json={**one, "status": "rejected", "reject_reason": "Trop salé"})
    judge(ids, "rejected")
    reason = {p["id"]: p["reject_reason"] for p in client.get("/api/products").json()}
    assert (seen(), reason[ids[1]]) == (["rejected"] * 3, "Trop salé")  # a reason already given stays
    judge(ids, "")  # to be judged again
    reason = {p["id"]: p["reject_reason"] for p in client.get("/api/products").json()}
    assert (seen(), reason[ids[1]]) == ([""] * 3, "")
    assert judge(ids, "maybe").status_code == 422 and judge([], "").status_code == 422


# ---------------------------------------------------------------- R-CLEAN-02: cards checked on the internet, and kept


def clock(app, when):
    app.state.clock = lambda: when


def test_R_CLEAN_02_a_card_is_reviewed_twice_then_left_alone_until_it_changes(client, app, box):
    body = {"name": "Riz test", "brand": "Marque A", "section": "Épicerie", "amount": 500, "amount_unit": "g"}
    p = client.post("/api/products", json={**body, "status": "approved"}).json()
    client.put(f"/api/products/{p['id']}/offers/carrefour", json={"price": 2})
    url = f"/api/products/{p['id']}"

    def due():
        return client.get(url).json()["to_review"]

    assert due()  # an approved product too: its pack may be wrong all the same
    run(client, "review")
    sent = next(x for t, x in box.llm.calls if t == "product_review")["products"][0]
    assert sent["web"][0]["title"] == "Marque A Riz test" and sent["per_unit"] == {"price": 4, "unit": "kg"}
    first = client.get(url).json()["checks"]
    assert [(c["result"], len(c["sources"])) for c in first] == [("ok", 1)]
    clock(app, NOW + timedelta(days=27))
    assert not due()
    clock(app, NOW + timedelta(days=28))
    assert due()
    run(client, "review")
    clock(app, NOW + timedelta(days=400))
    assert not due() and len(client.get(url).json()["checks"]) == 2
    client.put(url, json={**body, "status": "approved", "remarks": "Bon"})
    assert not due()  # the remarks are not the card
    client.put(url, json={**body, "status": "approved", "amount": 1000})
    assert due() and len(client.get(url).json()["checks"]) == 2  # what was done is still there


def test_R_CLEAN_02_what_the_user_says_of_a_proposal_is_kept(client, app):
    ids = [client.post("/api/products", json={"name": f"{n} vrac", "section": "Fruits"}).json()["id"] for n in "AB"]
    run(client, "review")
    for i, accept in zip(ids, (True, False), strict=True):
        client.post("/api/products/review/decision", json={"product_ids": [i], "accept": accept})
    a, b = (client.get(f"/api/products/{i}").json() for i in ids)
    assert (a["name"], a["checks"][0]["decision"], a["checks"][0]["changes"]) == ("A", "accepted", {"name": "A"})
    assert (b["name"], b["checks"][0]["decision"]) == ("B vrac", "refused")
    clock(app, NOW + timedelta(days=28))
    assert [client.get(f"/api/products/{i}").json()["to_review"] for i in ids] == [True, False]


def test_R_CLEAN_02_no_card_passes_when_the_internet_does_not_answer(client, box):
    p = client.post("/api/products", json={"name": "Riz", "section": "Épicerie"}).json()

    def down(query):
        raise RuntimeError("down")

    box.web.search = down
    assert run(client, "review")["status"] == "failed"
    got = client.get(f"/api/products/{p['id']}").json()
    assert (got["to_review"], got["checks"]) == (True, [])


def test_R_CLEAN_02_some_cards_each_night_once(client, app):
    ids = [client.post("/api/products", json={"name": f"P{n}", "section": "Fruits"}).json()["id"] for n in range(3)]
    assert client.get("/api/config").json()["review_products"] == 0  # it costs calls to the AI: the user starts it
    configure(client, review_products=2)
    client.put("/api/secrets", json={"ai:anthropic": "sk-ant-invented-key-1234"})

    def night(day, hour):
        clock(app, datetime(2026, 12, day, hour - 1, 0, tzinfo=UTC))  # Paris is one hour ahead
        app.state.review_tick()
        for _ in range(300):
            if (client.get("/api/products/run").json()["run"] or {}).get("status") != "running":
                break
            time.sleep(0.02)
        return sum(bool(client.get(f"/api/products/{i}").json()["checks"]) for i in ids)

    assert night(22, 3) == 0  # too early
    assert night(22, 4) == 2
    with app.state.db.sessions() as db, db.begin():  # started on the clock of the test
        db.scalar(select(ProductRun)).started_at = datetime(2026, 12, 22, 3, 0, tzinfo=UTC)
    assert night(22, 5) == 2  # once a night
    assert night(22, 12) == 2
    assert night(23, 4) == 3
    configure(client, review_products=0)
    client.post("/api/products", json={"name": "P4", "section": "Fruits"})
    assert night(24, 4) == 3 and len(client.get("/api/products").json()) == 4
    assert sum(p["to_review"] for p in client.get("/api/products").json()) == 1


def test_R_LAST_07_the_ai_puts_products_of_the_same_need_together_once(client, box):
    ids = [client.post("/api/products", json={"name": n}).json()["id"] for n in ("Savon doux", "Savon noir", "Riz")]
    client.put(f"/api/products/{ids[1]}", json={"name": "Savon noir", "alone": True})
    run(client, "review")
    assert [client.get(f"/api/products/{i}").json()["group"] for i in ids] == ["Savon", "", "Riz"]
    client.put(f"/api/products/{ids[2]}", json={"name": "Riz", "group": "Riz long"})
    client.post("/api/products", json={"name": "Riz rond"})
    run(client, "review")
    asked = [x for t, x in box.llm.calls if t == "product_groups"][-1]
    assert [p["name"] for p in asked["products"]] == ["Riz rond"] and asked["groups"] == ["Riz long", "Savon"]
    assert client.get(f"/api/products/{ids[2]}").json()["group"] == "Riz long"
    # Taken out of its group by the user, or a need the AI cannot tell: not asked again and again.
    client.put(f"/api/products/{ids[2]}", json={"name": "Riz", "group": ""})
    client.post("/api/products", json={"name": "Truc"})
    box.llm.no_group = True
    run(client, "review")
    count = len([t for t, _ in box.llm.calls if t == "product_groups"])
    client.put(f"/api/products/{ids[0]}", json={"name": "Savon très doux"})  # a card to review again
    run(client, "review")
    assert len([t for t, _ in box.llm.calls if t == "product_groups"]) == count
    assert client.get(f"/api/products/{ids[2]}").json()["group"] == ""


# ---------------------------------------------------------------- R-PACK-02: a pack that cannot be what its card says


def test_R_PACK_02_so_much_dearer_by_the_kilo_the_pack_is_wrong():
    assert products.doubtful(26.5, [2.06, 4.82])
    assert not products.doubtful(16.95, [6.6, 7.0])
    assert not products.doubtful(26.5, [])  # nothing to compare with


def test_R_PACK_02_one_pack_of_a_doubtful_size_until_its_card_is_checked(client):
    ids = []
    for name, amount, price in (("Frites A", 100, 2.65), ("Frites B", 1500, 3.09), ("Frites C", 600, 2.89)):
        body = {"name": name, "amount": amount, "amount_unit": "g", "section": "Épicerie"}
        ids.append(client.post("/api/products", json=body).json()["id"])
        client.put(f"/api/products/{ids[-1]}/offers/carrefour", json={"price": price})
    client.put("/api/ingredients", json={"name": "Frites", "product_ids": ids})
    wid = client.post("/api/weeks/by-date/2026-12-29").json()["id"]
    body = {"name": "Frites", "quantity": 720, "unit": "g"}
    out = client.post(f"/api/weeks/{wid}/shopping/items", json=body).json()

    def seen(out):
        [line] = out["products"]["lines"].values()
        return [(c["packs"], c["sure"], c["doubtful"]) for c in line["choices"]]

    assert seen(out) == [(1, False, True), (1, True, False), (2, True, False)]
    run(client, "review")  # really that dear: the internet says so
    assert seen(client.get(f"/api/weeks/{wid}/shopping").json())[0] == (8, True, False)


# ---------------------------------------------------------------- R-SHOP-07, R-CART-10


def test_R_SHOP_07_a_product_is_added_by_packs(client):
    body = {"name": "Œufs test", "amount": 6, "amount_unit": "pièce", "section": "Crèmerie"}
    p = client.post("/api/products", json=body).json()["id"]
    wid = client.post("/api/weeks/by-date/2026-12-29").json()["id"]

    def packs(n):
        out = client.put(f"/api/weeks/{wid}/shopping/products/{p}", json={"packs": n})
        assert out.status_code == 200, out.text
        lines = out.json()["products"]["lines"]
        return [(i["name"], i["quantity"], lines[str(i["id"])]["choices"][0]["packs"]) for i in out.json()["items"]]

    assert packs(1) == [("Œufs test", 1, 1)]
    assert packs(3) == [("Œufs test", 3, 3)]  # packs, not eggs
    assert packs(0) == [] and packs(0) == []
    assert client.put(f"/api/weeks/{wid}/shopping/products/{p}", json={"packs": 100}).status_code == 422
    assert client.put(f"/api/weeks/{wid}/shopping/products/999", json={"packs": 1}).status_code == 404


def test_R_CART_10_a_line_without_a_product_takes_the_one_put_in_the_cart(client):
    wid = client.post("/api/weeks/by-date/2026-12-29").json()["id"]
    item = client.post(f"/api/weeks/{wid}/shopping/items", json={"name": "éponges"}).json()["items"][0]["id"]
    found = {"ean": "2000000000602", "name": "Éponge verte", "size": "3 pièces", "price": 1.5}
    body = {"item_ids": [item], "store_id": "carrefour", "found": found}
    out = client.post(f"/api/weeks/{wid}/shopping/choice", json=body)
    assert out.status_code == 200, out.text
    line = client.get(f"/api/weeks/{wid}/shopping").json()["products"]["lines"][str(item)]
    assert [c["name"] for c in line["choices"]] == ["Éponge verte"]


def test_R_LAST_07_a_product_that_counts_alone_is_asked_not_replaced():
    wanted = products.Item("Dentifrice doux", "Marque A", "1", 75, "ml")
    shown = [products.Shown(products.Item("Dentifrice doux", "Marque A", "2", 100, "ml"), False)]
    assert products.choose(wanted, ["dentifrice"], shown) == (0, [0])
    assert products.choose(wanted, ["dentifrice"], shown, ask=True) == (None, [0])
