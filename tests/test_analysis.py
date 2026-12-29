"""R-SPEND: spending and prices, from the invoices."""

from __future__ import annotations

from datetime import date

from itadaki.domain import spending
from itadaki.domain.spending import Purchase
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
    assert client.get("/api/analysis").json()["orders"] == []
    send(client)
    later = invoice_pdf.pages(number="900000002", day="15/12/2026", before="14.20", paid="13.70")
    later[0] = [x.replace("3.00", "4.00") if "Riz test" in x else x for x in later[0]]
    assert send(client, invoice_pdf.pdf(later)).status_code == 200
    out = client.get("/api/analysis").json()
    assert (out["paid"], out["average"]) == (26.4, 13.2)
    assert [(o["day"], o["paid"]) for o in out["orders"]] == [("2026-11-03", 12.7), ("2026-12-15", 13.7)]
    # 5 of biscuits, 3 then 4 of rice; 1.20 of onions; neither the bags nor the milk, which was missing.
    assert out["aisles"] == [{"name": "Épicerie", "spent": 17.0}, {"name": "Fruits et légumes", "spent": 2.4}]
    assert out["rest"] == round(26.4 - 19.4, 2)
    assert out["products"][0]["name"] == "Biscuits test" and len(out["products"]) == 3
    rice = next(p for p in out["products"] if p["name"].startswith("Riz"))
    assert (rice["bought"], rice["spent"]) == (2, 7)
    assert rice["price"] == {"first": 3, "last": 4, "unit": "", "percent": 33.3}
    onion = next(p for p in out["products"] if p["name"].startswith("Oignon"))
    assert onion["price"]["unit"] == "kg"
    assert out["inflation"]["products"] == 3
    # The clock is on 2026-12-21: the first invoice is 48 days old.
    assert [len(client.get(f"/api/analysis?days={d}").json()["orders"]) for d in (47, 48)] == [1, 2]
    assert client.get("/api/analysis?days=0").status_code == 422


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
