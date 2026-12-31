"""R-INV-03: which invoices were read, which were refused and why, and what came of each time they were fetched."""

from __future__ import annotations

from tests import invoice_pdf
from tests.test_products import send

WRONG = invoice_pdf.pdf(invoice_pdf.pages(before="99.00"))


def keep(client, **body):
    r = client.post("/api/invoices/retrievals", json={"store": "carrefour", "source": "extension", **body})
    assert r.status_code == 200, r.text
    return r.json()


def test_R_INV_03_a_refusal_says_which_invoice_and_why(client):
    r = send(client, WRONG)
    assert r.status_code == 422 and "do not add up" in r.json()["detail"]  # a sentence, as every refusal
    assert r.json()["about"] == {
        "reason": "total",
        "number": "900000001",
        "day": "2026-11-03",
        "read": 13.2,
        "printed": 99.0,
    }
    assert send(client, b"not a pdf").json()["about"] == {"reason": "pdf"}
    assert send(client, invoice_pdf.pdf([["Bonjour"]])).json()["about"] == {"reason": "format"}


def test_R_INV_03_the_invoices_read_are_listed_with_their_lines(client):
    send(client)
    send(client, invoice_pdf.pdf(invoice_pdf.pages(number="900000002", day="10/11/2026")))
    out = client.get("/api/invoices").json()
    assert [x["number"] for x in out["invoices"]] == ["900000002", "900000001"]  # the last one first
    assert (out["last"], out["refused"]) == (None, [])
    first = out["invoices"][1]
    assert (first["store"], first["paid"], first["day"]) == ("Carrefour", 12.7, "2026-11-03") and first["read_at"]
    one = client.get(f"/api/invoices/{first['id']}").json()
    assert [x["name"] for x in one["lines"]][:2] == ["Biscuits test", "Riz test"]
    assert round(sum(x["spent"] for x in one["lines"]) + one["rest"], 2) == 12.7
    assert client.get("/api/invoices/999").status_code == 404


def test_R_INV_03_a_retrieval_is_kept_with_what_was_refused(client):
    refusal = {"name": "900000001", **send(client, WRONG).json()["about"]}
    out = keep(client, added=3, known=10, refused=[refusal, {"reason": "pdf", "name": "aide.pdf"}])
    assert {k: out["last"][k] for k in ("source", "added", "known", "refused")} == {
        "source": "extension",
        "added": 3,
        "known": 10,
        "refused": 2,
    }
    assert [(x["reason"], x["number"]) for x in out["refused"]] == [("total", "900000001"), ("pdf", "")]
    # Another time without it: what has a number is still missing, a file nobody can follow is forgotten.
    out = keep(client, source="file", added=1)
    assert out["last"]["source"] == "file"
    assert [x["number"] for x in out["refused"]] == ["900000001"]
    send(client)  # read at last
    assert client.get("/api/invoices").json()["refused"] == []


def test_R_INV_03_a_read_token_sees_the_invoices_but_keeps_nothing(client):
    def token(scope):
        made = client.post("/api/tokens", json={"name": scope, "scope": scope}).json()["token"]
        return {"authorization": f"Bearer {made}"}

    read, write = token("read"), token("write")
    client.cookies.clear()
    assert client.get("/api/invoices", headers=read).status_code == 200
    body = {"store": "carrefour", "source": "extension"}
    assert client.post("/api/invoices/retrievals", json=body, headers=read).status_code == 403
    assert client.post("/api/invoices/retrievals", json=body, headers=write).status_code == 200
    assert client.post("/api/invoices/retrievals", json=body | {"store": "x"}, headers=write).status_code == 404
    # What a token allows is said to who holds it.
    assert client.get("/api/meta", headers=read).json()["access"] == "read"
    assert client.get("/api/meta", headers=write).json()["access"] == "write"
    assert "access" not in client.get("/api/meta").json()
