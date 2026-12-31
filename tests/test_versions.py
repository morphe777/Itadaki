"""R-VERSION-01: recipe versions, compared with the main recipe and promoted."""

from __future__ import annotations

from itadaki.domain.versions import compare, compare_rows, compare_steps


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
            "rating": "improve",
        },
    ).json()
    assert v["rating"] == "improve"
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


def test_R_VERSION_02_line_by_line_with_the_detail_and_a_line_being_typed():
    main = [
        {"name": "Carotte", "quantity": 1, "unit": "pièce", "detail": "en dés"},
        {"name": "Sel", "quantity": None, "unit": "", "detail": ""},
    ]
    version = [
        {"name": "", "quantity": None, "unit": "", "detail": ""},
        {"name": "Carotte", "quantity": 1, "unit": "pièce", "detail": "râpée"},
    ]
    rows, removed = compare_rows(main, version)
    assert [r["change"] for r in rows] == ["", "changed"]
    assert (rows[1]["main"], rows[1]["version"]) == ("1 pièce · en dés", "1 pièce · râpée")
    assert removed == [main[1]]


def test_R_VERSION_02_the_same_ingredient_twice_is_compared_line_by_line():
    oil = [{"name": "Huile", "quantity": q, "unit": "cl", "detail": ""} for q in (1, 2)]
    assert compare(oil, oil) == []


def test_R_VERSION_02_steps_added_changed_removed():
    main = ["Cuire le riz 10 min.", "Couper la viande.", "Servir."]
    version = ["Cuire le riz 12 min.", "Servir.", "Ajouter la coriandre ciselée."]
    rows, removed = compare_steps(main, version)
    assert [r["change"] for r in rows] == ["changed", "", "added"]
    assert [p for p in rows[0]["parts"] if p["change"]] == [
        {"text": "10", "change": "removed"},
        {"text": "12", "change": "added"},
    ]
    assert removed == [{"position": 1, "text": "Couper la viande."}]
    assert compare_steps(main, main) == ([{"change": "", "parts": []}] * 3, [])
    assert compare_steps([], []) == ([], [])


def test_R_VERSION_02_a_draft_is_compared_without_being_saved(client):
    body = {"name": "Riz", "ingredients": [{"name": "Riz", "quantity": 200, "unit": "g"}], "steps": ["Cuire 10 min."]}
    rid = client.post("/api/recipes", json=body).json()["id"]
    v = client.post(f"/api/recipes/{rid}/versions", json={}).json()
    assert (v["ingredients"][0]["quantity"], v["steps"], v["step_changes"]) == (200, ["Cuire 10 min."], [])
    draft = {"ingredients": [{"name": "Riz", "quantity": 150, "unit": "g"}], "steps": ["Cuire 8 min.", "Servir."]}
    seen = client.post(f"/api/recipes/{rid}/versions/compare", json=draft).json()
    assert seen["ingredients"] == [{"name": "Riz", "change": "changed", "main": "200 g", "version": "150 g"}]
    assert [s["change"] for s in seen["steps"]] == ["changed", "added"]
    assert client.get(f"/api/recipes/{rid}/versions").json()[0]["changes"] == []  # nothing saved
    v = client.put(f"/api/recipes/{rid}/versions/{v['id']}", json=draft).json()
    assert v["step_changes"] == [{"number": 1, "change": "changed"}, {"number": 2, "change": "added"}]


def test_R_VERSION_02_punctuation_is_not_part_of_the_changed_words():
    """Bug: « coco. » → « coco et mijoter. » showed « coco » as removed then added."""
    rows, _ = compare_steps(["Ajouter le lait de coco."], ["Ajouter le lait de coco et mijoter."])
    assert [p for p in rows[0]["parts"] if p["change"]] == [{"text": " et mijoter", "change": "added"}]


def test_R_VERSION_03_a_proposal_of_the_ai_is_unread_until_it_is_opened(client):
    r = client.post("/api/recipes", json={"name": "Dahl", "steps": ["Cuire."]}).json()
    url = f"/api/recipes/{r['id']}/versions"
    by_hand = client.post(url, json={}).json()
    proposed = client.post(url, json={"steps": ["Cuire 20 min."], "unread": True}).json()
    assert (by_hand["unread"], proposed["unread"]) == (False, True)
    opened = client.put(f"{url}/{proposed['id']}", json={"unread": False}).json()
    assert opened["unread"] is False and opened["steps"] == ["Cuire 20 min."]
