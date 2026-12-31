"""R-SPEND: spending and prices, from the invoices."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import pytest

from itadaki.domain import spending
from itadaki.domain.spending import Eaten, Purchase
from itadaki.models import Product, ProductOffer, ProductPrice, StoreInvoice
from tests import invoice_pdf
from tests.test_api import configure
from tests.test_products import by_ean, send


def buys(*rows):
    return [Purchase(1, date.fromisoformat(d), n, price, grams) for d, n, price, grams in rows]


def test_R_SPEND_02_a_price_is_compared_from_the_first_purchase_to_the_last():
    t = spending.trend(buys(("2026-10-06", 1, 2.0, None), ("2026-12-01", 1, 2.2, None), ("2026-11-03", 3, 9.0, None)))
    assert (t.first, t.last, t.unit, t.percent) == (2.0, 2.2, "", 10.0)
    assert spending.trend(buys(("2026-10-06", 1, 2.0, None), ("2026-10-06", 1, 3.0, None))) is None  # one day
    assert spending.trend([]) is None


def test_R_SPEND_02_what_is_weighed_is_compared_by_the_kilo():
    """A smaller piece of cheese is not a cheaper one."""
    t = spending.trend(buys(("2026-10-06", 1, 5.0, 250), ("2026-12-01", 1, 4.4, 200)))
    assert (t.first, t.last, t.unit, t.percent) == (20.0, 22.0, "kg", 10.0)
    assert spending.trend(buys(("2026-10-06", 1, 5.0, None), ("2026-12-01", 1, 4.4, 200))) is None


def test_R_SPEND_03_each_product_counts_for_what_is_spent_on_it():
    dear = buys(("2026-10-06", 9, 10.0, None), ("2026-12-01", 0, 10.0, None))  # 90 spent, same price
    cheap = buys(("2026-10-06", 10, 1.0, None), ("2026-12-01", 0, 2.0, None))  # 10 spent, twice the price
    once = buys(("2026-10-06", 5, 8.0, None))
    assert spending.inflation([dear, cheap, once]) == (10.0, 2)
    assert spending.inflation([once]) is None


def test_R_SPEND_01_the_page_adds_up_with_the_invoices(client):
    configure(client, shopping_categories=["Épicerie"])  # an aisle of the invoices that is not one of the list stays
    assert client.get("/api/analysis").json()["weeks"] == []
    send(client)
    later = invoice_pdf.pages(number="900000002", day="15/12/2026", before="14.20", paid="13.70")
    later[0] = [x.replace("3.00", "4.00") if "Riz test" in x else x for x in later[0]]
    assert send(client, invoice_pdf.pdf(later)).status_code == 200
    out = client.get("/api/analysis").json()
    assert out["paid"] == 26.4
    assert [(o["day"], o["paid"]) for o in out["orders"]] == [("2026-11-03", 12.7), ("2026-12-15", 13.7)]
    # 5 of biscuits, 3 then 4 of rice; 1.20 of onions; neither the bags nor the milk, which was missing.
    assert out["aisles"] == [{"name": "Épicerie", "spent": 17.0}, {"name": "Fruits et légumes", "spent": 2.4}]
    assert out["rest"] == round(26.4 - 19.4, 2)
    assert out["products"][0]["name"] == "Biscuits test" and len(out["products"]) == 3
    rice = next(p for p in out["products"] if p["name"].startswith("Riz"))
    assert (rice["bought"], rice["spent"], rice["last"]) == (2, 7, {"price": 4, "unit": ""})
    assert rice["price"] == {"first": 3, "last": 4, "unit": "", "percent": 33.3}
    onion = next(p for p in out["products"] if p["name"].startswith("Oignon"))
    assert onion["price"]["unit"] == onion["last"]["unit"] == "kg"
    assert out["inflation"]["products"] == 3
    # The clock is on Monday 2026-12-21; whole weeks, from the Tuesday before: the first invoice is 48 days old.
    assert [len(client.get(f"/api/analysis?days={d}").json()["orders"]) for d in (41, 42, 48)] == [1, 2, 2]
    assert client.get("/api/analysis?days=0").status_code == 422


@pytest.fixture
def buy(app):
    """An order read, without its PDF: buy(day, paid, {product: (aisle, price, count)}); gives the products by name."""
    ids: dict[str, int] = {}

    def add(day, paid, lines):
        with app.state.db.sessions() as db, db.begin():
            number = db.query(StoreInvoice).count() + 1
            order = StoreInvoice(store_id="carrefour", number=str(number), day=date.fromisoformat(day), paid=paid)
            db.add(order)
            db.flush()
            for name, (aisle, price, count) in lines.items():
                p = db.get(Product, ids[name]) if name in ids else Product(name=name, section=aisle, offers=[])
                db.add(p)
                offer = p.offers[0] if p.offers else ProductOffer(store_id="carrefour", prices=[])
                if not p.offers:
                    p.offers.append(offer)
                offer.prices.append(
                    ProductPrice(day=order.day, price=price, source="invoice", bought=count, invoice_id=order.id)
                )
                db.flush()
                ids[name] = p.id
        return ids

    return add


def card(app, product_id, **values):
    with app.state.db.sessions() as db, db.begin():
        for key, value in values.items():
            setattr(db.get(Product, product_id), key, value)


def look(client, query=""):
    return client.get(f"/api/analysis{query}").json()


def test_R_SPEND_04_two_orders_of_a_week_are_one_amount(client, buy):
    buy("2026-09-22", 95, {"Riz": ("Épicerie", 100, 1)})
    buy("2026-09-22", 60, {"Steak": ("Viande", 60, 1)})
    buy("2026-09-28", 5, {"Riz": ("Épicerie", 5, 1)})  # a Monday: the week goes from Tuesday to Tuesday
    buy("2026-09-29", 120, {"Riz": ("Épicerie", 120, 1)})
    buy("2026-10-06", 177, {"Riz": ("Épicerie", 177, 1)})
    out = look(client)
    assert [(w["start"], w["paid"], len(w["orders"])) for w in out["weeks"]] == [
        ("2026-09-22", 160, 3),
        ("2026-09-29", 120, 1),
        ("2026-10-06", 177, 1),
    ]
    assert out["average"] == {"week": None, "month": None}  # three weeks: too few
    first = out["weeks"][0]
    assert first["aisles"] == [{"name": "Épicerie", "spent": 105}, {"name": "Viande", "spent": 60}]
    assert [(x["bought"], x["spent"]) for x in first["bought"]] == [(2, 105), (1, 60)]
    for x in (out, *out["weeks"], *out["months"]):
        assert round(sum(a["spent"] for a in x["aisles"]) + x["rest"], 2) == x["paid"]
    buy("2026-11-03", 143, {"Riz": ("Épicerie", 143, 1)})
    out = look(client)
    assert out["average"]["week"] == 150  # 600 on 4 weeks with an order
    assert [(m["start"], m["whole"], m["paid"]) for m in out["months"]] == [
        ("2026-09-01", False, 280),  # the invoices start on the 22nd
        ("2026-10-01", True, 177),
        ("2026-11-01", True, 143),
    ]
    assert out["average"]["month"] == 160
    buy("2026-12-15", 1000, {"Riz": ("Épicerie", 1000, 1)})
    out = look(client)
    assert out["months"][-1]["whole"] is False  # December goes on
    assert out["average"]["month"] == 160


def test_R_SPEND_04_a_month_is_whole_once_over_and_known_from_its_first_day():
    whole = spending.whole_month
    assert whole(date(2026, 12, 1), date(2026, 9, 22), date(2026, 12, 31)) is False
    assert whole(date(2026, 12, 1), date(2026, 9, 22), date(2027, 1, 1)) is True
    assert whole(date(2026, 9, 1), date(2026, 9, 1), date(2027, 1, 1)) is True
    assert whole(date(2026, 9, 1), date(2026, 9, 2), date(2027, 1, 1)) is False


def test_R_SPEND_05_prices_that_move():
    def at(first, last, days=("2026-10-06", "2026-10-13", "2026-10-20")):
        return buys(*((d, 1, first if n == 0 else last, None) for n, d in enumerate(days)))

    rows = {
        1: at(2, 2.02),  # 1 %
        2: at(2, 2.01),  # less: steady
        3: at(2, 2.4),
        4: at(2, 2.2),
        5: at(2, 2.1),
        6: at(2, 1.9),
        7: at(2, 1.5),
        8: at(2, 4, ("2026-10-06", "2026-10-13")),  # two days only
        9: at(2, 4, ("2026-10-06", "2026-10-06", "2026-10-13")),
    }
    assert spending.movers(rows) == [3, 4, 5, 7]
    assert spending.movers({2: rows[2]}) == []


def test_R_SPEND_06_the_quality_is_the_share_of_what_is_spent(client, buy, app):
    assert look(client)["quality"] is None
    lines = {"Lentilles": ("Épicerie", 30, 1), "Chips": ("Épicerie", 10, 1), "Steak": ("Viande", 50, 1)}
    ids = buy("2026-12-15", 100, {**lines, "Savon": ("Hygiène", 10, 1)})
    card(app, ids["Lentilles"], facts={"nutriscore": "a"})
    card(app, ids["Chips"], facts={"nutriscore": "e", "nova": 4})
    out = look(client)["quality"]
    assert out == {"shares": {"a": 75, "b": 0, "c": 0, "d": 0, "e": 25}, "products": 2}
    card(app, ids["Chips"], facts={"nutriscore": "b", "nova": 4})  # the letter alone, not the health score
    assert look(client)["quality"]["shares"]["b"] == 25


def test_R_SPEND_07_meals_and_people_served():
    dish = Eaten(4, 2)
    assert spending.eaten([dish, Eaten(3), Eaten(5, counted=False)]) == (2, 9)
    # Leftovers already counted with the dish they come from, or not, or in part.
    assert spending.eaten([dish, Eaten(2, leftovers=True)]) == (2, 6)
    assert spending.eaten([Eaten(4), Eaten(2, leftovers=True)]) == (2, 6)
    assert spending.eaten([dish, Eaten(3, leftovers=True)]) == (2, 7)
    assert spending.eaten([Eaten(4, 2, counted=False), Eaten(2, leftovers=True)]) == (1, 2)


def test_R_SPEND_07_the_discounts_are_shared_out_and_the_house_left_out():
    aisles = {"Viande": 60.0, "Maison": 20.0, "": 20.0}
    assert spending.food(90, aisles, ["Maison"]) == 72
    assert spending.food(90, {}, []) == 0
    assert spending.meal_average([(100, 10), (100, 10), (100, 10)]) is None
    assert spending.meal_average([(100, 10), (100, 10), (100, 10), (300, 20)]) == 12  # not 11.25


def menu(client, start, guests=4):
    """A week of a single dish, eaten on its second day by `guests`; gives its slot."""
    dish = client.post("/api/recipes", json={"name": f"Plat {start}", "base_servings": 4}).json()
    w = client.post(f"/api/weeks/by-date/{start}").json()
    for s in w["slots"]:
        client.patch(f"/api/weeks/{w['id']}/slots/{s['id']}", json={"covered": False, "leftovers": 0})
    w = client.post(f"/api/weeks/{w['id']}/proposals", json={"recipe_id": dish["id"]}).json()
    url = f"/api/weeks/{w['id']}/slots/{w['slots'][3]['id']}"
    client.patch(url, json={"covered": True, "fixed": "", "guests": guests})
    r = client.patch(url, json={"proposal_id": w["proposals"][0]["id"]})
    assert r.status_code == 200, r.text
    return url, w


def test_R_SPEND_07_what_a_meal_costs_follows_who_eats_it(client, buy, app):
    buy("2026-12-15", 50, {"Riz": ("Épicerie", 50, 1)})
    buy("2026-12-22", 90, {"Steak": ("Viande", 80, 1), "Éponge": ("Maison", 20, 1)})
    menu(client, "2026-12-15")  # before the menus say who ate: nothing is worked out
    url, week = menu(client, "2026-12-22")
    monday = datetime(2026, 12, 28, 20, tzinfo=UTC)
    app.state.clock = lambda: monday
    assert look(client)["meals"] == {"weeks": [], "average": None}  # not over
    app.state.clock = lambda: monday + timedelta(days=2)
    out = look(client)["meals"]
    assert out["weeks"] == [{"start": "2026-12-22", "food": 72, "meals": 1, "served": 4, "cost": 18}]
    assert out["average"] is None
    client.patch(url, json={"guests": 6})
    assert look(client)["meals"]["weeks"][0]["cost"] == 12  # more people, less for each
    client.patch(url, json={"leftovers": 2})
    assert look(client)["meals"]["weeks"][0]["served"] == 8
    # A second meal, then said not to have been made: the first one alone pays for the week.
    other = f"/api/weeks/{week['id']}/slots/{week['slots'][5]['id']}"
    dish = client.post("/api/recipes", json={"name": "Autre plat", "base_servings": 4}).json()
    week = client.post(f"/api/weeks/{week['id']}/proposals", json={"recipe_id": dish["id"]}).json()
    client.patch(other, json={"covered": True, "fixed": "", "guests": 4})
    client.patch(other, json={"proposal_id": week["proposals"][-1]["id"]})
    assert look(client)["meals"]["weeks"][0]["cost"] == 6
    r = client.put(f"{other}/rating", json={"rating": "skipped"})
    assert r.status_code == 200, r.text
    assert look(client)["meals"]["weeks"][0]["cost"] == 9
    # Out of the menu: not cooked with what is bought. « Leftovers » are, unless counted already.
    client.put(f"{other}/rating", json={"rating": ""})
    client.patch(other, json={"fixed": "", "off_track": "Restaurant"})
    assert look(client)["meals"]["weeks"][0]["served"] == 8
    client.patch(other, json={"off_track": "Restes"})
    assert look(client)["meals"]["weeks"][0]["served"] == 10  # 4 people, 2 of them counted with the dish


def test_R_SPEND_07_four_weeks_are_needed_for_an_average(client, buy, app):
    for n in range(4):
        start = date(2026, 12, 22) + timedelta(weeks=n)
        buy(start.isoformat(), 40 + 40 * n, {"Riz": ("Épicerie", 40 + 40 * n, 1)})
        menu(client, start.isoformat())
        app.state.clock = lambda start=start: (
            datetime(start.year, start.month, start.day, 12, tzinfo=UTC) + timedelta(days=8)
        )
        out = look(client)["meals"]
        assert len(out["weeks"]) == n + 1
        assert (out["average"] is None) is (n < 3)
    assert out["average"] == 25  # 400 / 16


FRIES = {"amount": 700, "amount_unit": "g", "facts": {"nutriscore": "c"}}
OVEN = {"amount": 1500, "amount_unit": "g", "facts": {"nutriscore": "c"}}


def fries(client, buy, app):
    ids = buy("2026-12-08", 6, {"Allumettes": ("Surgelés", 2.65, 1), "Spécial four": ("Surgelés", 3.09, 1)})
    card(app, ids["Allumettes"], **FRIES)
    card(app, ids["Spécial four"], **OVEN)
    both = [ids["Allumettes"], ids["Spécial four"]]
    r = client.put("/api/ingredients", json={"name": "Frites", "product_ids": both})
    assert r.status_code == 200, r.text
    return both


def test_R_SPEND_08_the_same_need_for_less(client, buy, app):
    a, b = fries(client, buy, app)
    (x,) = look(client)["cheaper"]
    assert (x["now"]["id"], x["now"]["price"], x["best"]["id"], x["best"]["price"], x["best"]["unit"]) == (
        *(a, 3.79),
        *(b, 2.06, "kg"),
    )
    assert x["percent"] == -45.6
    for values in (
        {"facts": {"nutriscore": "d"}},  # not as good
        {"facts": {}},  # nobody knows
        {"status": "rejected"},
        {"alone": True},
        {"amount": None},
        {"amount": 900},  # 3.43 a kilo: not 10 % less
        {"amount_unit": "ml"},
    ):
        card(app, b, **(OVEN | values))
        assert look(client)["cheaper"] == [], values
        card(app, b, **(OVEN | {"status": "", "alone": False}))
    app.state.clock = lambda: datetime(2027, 7, 1, tzinfo=UTC)  # prices more than 6 months old
    assert look(client)["cheaper"] == []


def test_R_SPEND_08_the_one_preferred_is_taken_by_the_next_list(client, buy, app):
    a, b = fries(client, buy, app)
    (x,) = look(client)["cheaper"]
    for need in x["needs"]:
        client.put("/api/ingredients", json={"name": need["name"], "product_ids": [b, *need["product_ids"]]})
    assert look(client)["cheaper"] == []
    dish = client.post(
        "/api/recipes", json={"name": "Steak frites", "ingredients": [{"name": "Frites", "quantity": 1, "unit": "kg"}]}
    ).json()
    w = client.post("/api/weeks/by-date/2026-12-22").json()
    w = client.post(f"/api/weeks/{w['id']}/proposals", json={"recipe_id": dish["id"]}).json()
    slot = next(s for s in w["slots"] if s["covered"] and not s["fixed"])
    client.patch(f"/api/weeks/{w['id']}/slots/{slot['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    client.post(f"/api/weeks/{w['id']}/shopping", json={})
    lines = client.get(f"/api/weeks/{w['id']}/shopping").json()["products"]["lines"].values()
    assert [c["product_id"] for x in lines for c in x["choices"]] == [b, a]
    client.put("/api/ingredients", json={"name": "Frites", "product_ids": [a, b]})  # undone
    assert len(look(client)["cheaper"]) == 1


def test_R_SPEND_08_a_group_no_recipe_has_is_a_need_too(client, buy, app):
    """Coffee: bought when it runs out. The one preferred is what is proposed then (R-LAST-04)."""
    ids = {}
    for day in ("2026-11-24", "2026-12-01", "2026-12-08"):
        ids = buy(day, 9, {"Café grain": ("Épicerie", 6, 1), "Café doux": ("Épicerie", 3, 1)})
    ids = buy("2026-12-15", 6, {"Café grain": ("Épicerie", 6, 1)})
    for name in ids:
        r = client.put(
            f"/api/products/{ids[name]}", json={"name": name, "amount": 500, "amount_unit": "g", "group": "Café"}
        )
        assert r.status_code == 200, r.text
    (x,) = look(client)["cheaper"]
    assert (x["needs"][0]["name"], x["now"]["name"], x["best"]["name"]) == ("Café", "Café grain", "Café doux")
    w = client.post("/api/weeks/by-date/2026-12-22").json()

    def proposed():
        return [r["name"] for r in client.get(f"/api/weeks/{w['id']}/shopping").json()["products"]["restock"]]

    assert proposed() == ["Café grain"]
    client.put(
        "/api/ingredients", json={"name": "Café", "product_ids": [ids["Café doux"], *x["needs"][0]["product_ids"]]}
    )
    assert proposed() == ["Café doux"]
    assert look(client)["cheaper"] == []


def test_R_SPEND_02_an_invoice_read_again_gives_the_weights_and_nothing_else(client, app):
    send(client)
    before = by_ean(client)
    with app.state.db.sessions() as db, db.begin():
        db.connection().exec_driver_sql("UPDATE product_prices SET grams = NULL")
    assert send(client).json()["known"] is True
    with app.state.db.sessions() as db:
        rows = db.connection().exec_driver_sql("SELECT price, grams FROM product_prices ORDER BY id").all()
    assert [g for p, g in rows if p == 1.2] == [220] and sum(g is not None for _, g in rows) == 1
    assert by_ean(client) == before
