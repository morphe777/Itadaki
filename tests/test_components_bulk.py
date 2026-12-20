"""R-COMP-01: the same change on several components, all or nothing."""

from __future__ import annotations


def names(client):
    return {c["name"]: c["category"] for c in client.get("/api/components").json()}


def test_R_COMP_01_category_then_delete_all_or_nothing(client):
    ids = [
        client.post("/api/components", json={"name": n, "category": "vegetable"}).json()["id"] for n in ("A", "B", "C")
    ]
    bulk = lambda **body: client.post("/api/components/bulk", json=body)  # noqa: E731
    assert bulk(ids=ids[:2], action="category", category="starch").json() == {"changed": 2}
    assert names(client) == {"A": "starch", "B": "starch", "C": "vegetable"}
    assert bulk(ids=[ids[0], 9999], action="delete").status_code == 404  # nothing is deleted
    assert bulk(ids=[ids[0]], action="category").status_code == 422
    assert bulk(ids=[ids[0]], action="delete", category="sauce").status_code == 422
    assert bulk(ids=[], action="delete").status_code == 422
    assert len(names(client)) == 3
    assert bulk(ids=ids[1:], action="delete").json() == {"changed": 2}
    assert names(client) == {"A": "starch"}
