"""Units (R-UNIT-01), tags (R-TAG-01, R-TAG-02), description (R-DESC-01), deleting or rejecting (R-DISC-13), another
dish with a wish (R-PROP-04)."""

from __future__ import annotations

import json

import pytest
from alembic import command
from alembic.config import Config

from itadaki.db import MIGRATIONS_DIR, make_engine
from itadaki.domain import tags, units
from itadaki.engine.schemas import EstimatesOut, RecipeOut
from tests.conftest import seed, stock
from tests.test_api import configure, open_week, run_engine
from tests.test_mcp import call, token_of
from tests.test_migration_0026 import insert


@pytest.mark.parametrize(
    ("typed", "unit"),
    [
        ("c a s", "c. à s."),
        ("cuillères à soupe", "c. à s."),
        ("C. à café", "c. à c."),
        ("Gousses", "gousse"),
        ("pièce(s)", "pièce"),
        ("Grammes", "g"),
        ("L", "l"),
        ("botte", None),
        ("dl", None),
        ("c", None),
    ],
)
def test_R_UNIT_01_a_spelling_leads_to_a_unit_of_the_list(typed, unit):
    assert units.find(typed) == unit


def test_R_UNIT_01_every_unit_of_the_list_is_itself():
    assert [units.find(u) for u in units.UNITS] == list(units.UNITS)
    assert units.tidy("", 3) == "pièce" and units.tidy("", None) == ""
    assert units.tidy("botte", 1) == "botte"  # nothing is lost: the form says it


def test_R_UNIT_01_the_api_refuses_another_unit_and_names_the_right_one(client):
    def add(unit):
        return client.post(
            "/api/recipes", json={"name": "R", "ingredients": [{"name": "Miel", "quantity": 1, "unit": unit}]}
        )

    assert "write « c. à s. »" in add("c a s").text
    refused = add("botte")
    assert refused.status_code == 422 and "bouquet" in refused.text
    assert client.get("/api/recipes").json() == []
    assert add("c. à s.").json()["ingredients"][0]["unit"] == "c. à s."
    assert add("").json()["ingredients"][0]["unit"] == "pièce"
    comp = {
        "name": "Riz",
        "category": "starch",
        "ingredients": [{"name": "Riz", "quantity_per_person": 1, "unit": "bol"}],
    }
    assert client.post("/api/components", json=comp).status_code == 422
    rid = client.get("/api/recipes").json()[0]["id"]
    v = client.post(f"/api/recipes/{rid}/versions", json={}).json()
    body = {"ingredients": [{"name": "Miel", "quantity": 1, "unit": "bol"}]}
    assert client.put(f"/api/recipes/{rid}/versions/{v['id']}", json=body).status_code == 422


def test_R_UNIT_01_an_ai_reads_the_list_and_the_reason(client):
    token = token_of(client, "write")
    recipe = {"name": "Tarte", "ingredients": [{"name": "Miel", "quantity": 1, "unit": "cs"}]}
    refused, _ = call(client, token, "add_recipe", {"recipe": recipe})
    assert refused["isError"] is True and "write « c. à s. »" in refused["content"][0]["text"]
    assert '"c. à s."' in json.dumps(RecipeOut.model_json_schema(), ensure_ascii=False)


def test_R_TAG_01_one_spelling_whatever_is_typed(client):
    r = client.post("/api/recipes", json={"name": "R", "tags": ["plat FAMILIAL", "Plat familial", " bœuf ", ""]}).json()
    assert r["tags"] == ["Plat familial", "Bœuf"]
    c = client.post("/api/components", json={"name": "C", "category": "sauce", "tags": ["ÉPICÉ"]}).json()
    assert c["tags"] == ["Épicé"]


def test_R_TAG_02_look_alikes_without_ai():
    names = ["Bœuf", "Boeufs", "Pâte", "Pâtes", "Asiatique", "Asie", "Riz"]
    assert tags.alike(names) == [["Bœuf", "Boeufs"], ["Pâte", "Pâtes"]]  # synonyms are not look-alikes
    assert tags.merge(["Pâtes", "Riz", "Pâte"], ["Pâtes"], "Pâte") == ["Pâte", "Riz"]


def test_R_TAG_02_look_alikes_are_shown_then_merged_everywhere(client):
    for name, tag in (("A", "Pâtes"), ("B", "Pâtes"), ("C", "Pâte")):
        client.post("/api/recipes", json={"name": name, "tags": [tag, "Rapide"]})
    client.post("/api/components", json={"name": "D", "category": "starch", "tags": ["Pâte", "Pâtes"]})
    (group,) = client.get("/api/tags/alike").json()
    assert group == [
        {"name": "Pâtes", "recipes": ["A", "B"], "components": ["D"]},  # the most used first
        {"name": "Pâte", "recipes": ["C"], "components": ["D"]},
    ]
    assert client.post("/api/tags/merge", json={"tags": ["Pâte"], "keep": "Pâtes"}).json() == {"changed": 2}
    assert client.get("/api/tags/alike").json() == []
    assert [t["name"] for t in client.get("/api/tags").json()] == ["Pâtes", "Rapide"]
    assert client.get("/api/components").json()[0]["tags"] == ["Pâtes"]
    assert client.post("/api/tags/merge", json={"tags": ["Rapide"], "keep": " "}).status_code == 422


def test_R_DESC_01_written_once_then_kept_and_shown_on_the_week(client, box):
    ids = seed(client)
    mine = client.get(f"/api/recipes/{ids['Curry test']}").json()
    client.put(f"/api/recipes/{mine['id']}", json={**mine, "description": "Le mien."})
    configure(client)
    week = run_engine(client, open_week(client)["id"])
    texts = {r["name"]: r["description"] for r in client.get("/api/recipes").json()}
    assert texts["Curry test"] == "Le mien." and texts["Hachis test"] == "Hachis test : test."
    assert texts["Gratin raté"] == ""  # never proposed: not worth a question
    assert all(p["description"] for p in week["proposals"] if p["kind"] == "recipe")
    p = next(p for p in week["proposals"] if p["kind"] == "recipe")
    week = client.post(f"/api/weeks/{week['id']}/proposals/{p['id']}/select").json()
    assert next(s for s in week["slots"] if s["proposal_id"] == p["id"])["description"] == p["description"]
    run_engine(client, week["id"])
    assert [t for t, _ in box.llm.calls].count("recipe_estimate") == 1
    # An older client that says nothing about it changes nothing.
    assert client.put(f"/api/recipes/{mine['id']}", json={"name": "Curry test"}).json()["description"] == "Le mien."
    # An answer without a description still gives the times.
    old = {"recipes": [{"id": "r1", "prep_minutes": 1, "cook_minutes": 1, "effort": "simple"}]}
    assert EstimatesOut.model_validate(old).recipes[0].description == ""


def test_R_DISC_13_a_deleted_discovery_may_come_back_a_rejected_one_never(client, box):
    first, second = stock(client, 2)["items"]
    client.post(f"/api/discoveries/{first['id']}/reject")
    assert client.delete(f"/api/recipes/{second['id']}").status_code == 200
    box.llm.calls.clear()
    stock(client, 1)
    known = " | ".join(next(p for t, p in box.llm.calls if t == "discovery_titles")["known"])
    assert first["name"] in known and second["name"] not in known


def test_R_PROP_04_a_wish_reaches_the_chef_with_the_dish_refused(client, box):
    seed(client)
    for n in range(20):
        client.post("/api/recipes", json={"name": f"Soupe {n}", "status": "again"})
    configure(client)
    week = run_engine(client, open_week(client)["id"])
    old = next(p for p in week["proposals"] if p["status"] == "proposed")
    others = {p["id"] for p in week["proposals"]} - {old["id"]}
    box.llm.calls.clear()
    body = {"replace_proposal_id": old["id"], "instruction": "plus léger"}
    week = run_engine(client, week["id"], **body)
    chef = next(p for t, p in box.llm.calls if t == "chef")
    assert (chef["replaces"], chef["instruction"]) == (old["label"], "plus léger")
    assert len(chef["meals"]) == 1
    assert others <= {p["id"] for p in week["proposals"]}  # the other meals do not change


def test_migration_0027_spellings_are_the_same_everywhere(tmp_path):
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    with make_engine(tmp_path / "m.db").begin() as c:
        cfg.attributes["connection"] = c
        command.upgrade(cfg, "0026")
        insert(c, "recipes", id=1, name="R", tags=json.dumps(["bœuf", "Bœuf", "plat FAMILIAL"]))
        insert(c, "components", id=1, name="C", tags="[]")
        for q, u in ((1, "c. à soupe"), (2, "gousse(s)"), (3, ""), (None, ""), (1, "botte")):
            insert(c, "recipe_ingredients", recipe_id=1, name="I", quantity=q, unit=u)
        insert(c, "component_ingredients", component_id=1, name="I", quantity_per_person=2, unit="")
        old = [{"name": "Miel", "quantity": 1, "unit": "c. à café", "detail": ""}]
        insert(c, "recipe_versions", recipe_id=1, number=2, ingredients=json.dumps(old))
        command.upgrade(cfg, "0027")

        def column(sql):
            return list(c.exec_driver_sql(sql).scalars())

        assert column("SELECT unit FROM recipe_ingredients ORDER BY id") == ["c. à s.", "gousse", "pièce", "", "botte"]
        assert column("SELECT unit FROM component_ingredients") == ["pièce"]
        assert json.loads(column("SELECT ingredients FROM recipe_versions")[0]) == [{**old[0], "unit": "c. à c."}]
        assert json.loads(column("SELECT tags FROM recipes")[0]) == ["Bœuf", "Plat familial"]
        assert column("SELECT description FROM recipes") == [""]
