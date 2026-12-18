"""R-VERSION-01: recipe versions, compared with the main recipe and promoted."""

from __future__ import annotations

from itadaki.domain.versions import compare


def test_R_VERSION_01_compare_added_removed_changed():
    main = [
        {"name": "Carotte", "quantity": 1, "unit": "pièce", "detail": ""},
        {"name": "Sel", "quantity": None, "unit": "", "detail": ""},
        {"name": "Bouillon de poulet", "quantity": 1.5, "unit": "l", "detail": ""},
    ]
    version = [
        {"name": "carottes", "quantity": 1, "unit": "pièce", "detail": ""},  # same ingredient, unchanged
        {"name": "Bouillon de poulet", "quantity": 2, "unit": "l", "detail": ""},
        {"name": "Gingembre", "quantity": 5, "unit": "cm", "detail": "tranché"},
    ]
    assert compare(main, version) == [
        {"name": "Bouillon de poulet", "change": "changed", "main": "1.5 l", "version": "2 l"},
        {"name": "Gingembre", "change": "added", "main": "", "version": "5 cm"},
        {"name": "Sel", "change": "removed", "main": "", "version": ""},
    ]


def test_R_VERSION_01_compare_detail_change_counts():
    a = [{"name": "Carotte", "quantity": 1, "unit": "", "detail": "en rondelles"}]
    b = [{"name": "Carotte", "quantity": 1, "unit": "", "detail": "en julienne"}]
    assert [c["change"] for c in compare(a, b)] == ["changed"]
    assert compare(a, a) == []


def _recipe(client):
    return client.post(
        "/api/recipes",
        json={
            "name": "Soupe",
            "base_servings": 4,
            "ingredients": [{"name": "Bouillon", "quantity": 1.5, "unit": "l"}],
            "steps": ["Chauffer."],
        },
    ).json()


def test_R_VERSION_01_new_version_copies_the_main_recipe_then_is_edited(client):
    r = _recipe(client)
    v = client.post(f"/api/recipes/{r['id']}/versions", json={"comment": "Plus de bouillon"}).json()
    assert (v["number"], v["comment"], v["changes"]) == (2, "Plus de bouillon", [])
    v = client.put(
        f"/api/recipes/{r['id']}/versions/{v['id']}",
        json={
            "ingredients": [{"name": "Bouillon", "quantity": 2, "unit": "l"}, {"name": "Carotte en julienne"}],
            "rating": "good",
        },
    ).json()
    assert v["rating"] == "good"
    assert v["ingredients"][1] == {"name": "Carotte", "detail": "en julienne", "quantity": None, "unit": ""}
    assert [c["change"] for c in v["changes"]] == ["changed", "added"]
    assert client.put(f"/api/recipes/{r['id']}/versions/{v['id']}", json={"rating": "bof"}).status_code == 422


def test_R_VERSION_01_promotion_keeps_the_former_main_recipe_as_a_version(client):
    r = _recipe(client)
    v = client.post(f"/api/recipes/{r['id']}/versions", json={}).json()
    client.put(
        f"/api/recipes/{r['id']}/versions/{v['id']}",
        json={"base_servings": 3, "ingredients": [{"name": "Bouillon", "quantity": 2, "unit": "l"}], "steps": ["A."]},
    )
    main = client.post(f"/api/recipes/{r['id']}/versions/{v['id']}/promote").json()
    assert main["base_servings"] == 3 and main["steps"] == ["A."]
    assert main["ingredients"][0]["quantity"] == 2
    left = client.get(f"/api/recipes/{r['id']}/versions").json()
    assert [(x["number"], x["comment"]) for x in left] == [(3, "Ancienne version principale")]
    assert left[0]["ingredients"][0]["quantity"] == 1.5


def test_R_VERSION_01_versions_leave_with_their_recipe(client):
    r = _recipe(client)
    v = client.post(f"/api/recipes/{r['id']}/versions", json={}).json()
    assert client.delete(f"/api/recipes/{r['id']}/versions/{v['id']}").json() == {"ok": True}
    client.post(f"/api/recipes/{r['id']}/versions", json={})
    client.delete(f"/api/recipes/{r['id']}")
    assert client.get(f"/api/recipes/{r['id']}/versions").status_code == 404
