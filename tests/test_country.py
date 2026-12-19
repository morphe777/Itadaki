"""Country of a recipe (R-COUNTRY-01)."""

from __future__ import annotations

import json
import sqlite3

from itadaki.domain.country import split_country


def test_R_COUNTRY_01_a_country_tag_becomes_the_country():
    assert split_country("", ["Japonais", "rapide"]) == ("JP", ["rapide"])
    assert split_country("", ["coréens", "Korean", "épicé"]) == ("KR", ["épicé"])
    assert split_country("IT", ["japonais"]) == ("IT", [])  # set by hand: it wins, the tag still leaves
    assert split_country("", ["rapide", "végétarien"]) == ("", ["rapide", "végétarien"])


def test_R_COUNTRY_01_recipes_keep_their_country_apart_from_tags(client):
    r = client.post("/api/recipes", json={"name": "Bibimbap", "tags": ["coréen", "riz"]}).json()
    assert (r["country"], r["tags"]) == ("KR", ["riz"])
    r = client.put(f"/api/recipes/{r['id']}", json={"name": "Bibimbap", "tags": ["riz"], "country": ""}).json()
    assert r["country"] == ""  # cleared by hand
    r = client.put(f"/api/recipes/{r['id']}", json={"name": "Bibimbap", "tags": ["riz"], "country": "KR"}).json()
    assert r["country"] == "KR"
    assert client.put(f"/api/recipes/{r['id']}", json={"name": "B", "country": "Korea"}).status_code == 422


def test_R_COUNTRY_01_discoveries_of_the_engine_get_their_country(client, box):
    from tests.conftest import stock
    from tests.test_api import configure, open_week, run_engine

    stock(client, 1)
    configure(client, new_per_week=1, bonus_count=0)
    week = run_engine(client, open_week(client)["id"])
    new = next(p for p in week["proposals"] if p["source"] == "new")
    assert new["country"] == "JP"  # the fake engine tags its discoveries « japonais »
    client.patch(f"/api/weeks/{week['id']}/proposals/{new['id']}", json={"status": "kept"})
    recipe = next(r for r in client.get("/api/recipes").json() if r["name"] == new["label"])
    assert (recipe["country"], recipe["tags"]) == ("JP", ["rapide"])


def test_R_COUNTRY_01_migration_moves_country_tags(tmp_path):
    from alembic import command
    from alembic.config import Config

    from itadaki.db import MIGRATIONS_DIR, make_engine

    engine = make_engine(tmp_path / "m.db")
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "0008")
        for rid, tags in ((1, ["japonais", "rapide"]), (2, ["rapide"])):
            conn.exec_driver_sql(
                "INSERT INTO recipes (id, name, base_servings, steps, tags, equipment, status, notes, source_url, "
                "origin, photo, created_at, updated_at) VALUES (?, 'R', 4, '[]', ?, '[]', 'validated', '', '', "
                "'manual', '', '2026-12-21 09:00:00', '2026-12-21 09:00:00')",
                (rid, json.dumps(tags)),
            )
        command.upgrade(cfg, "head")
    rows = sqlite3.connect(tmp_path / "m.db").execute("SELECT country, tags FROM recipes ORDER BY id").fetchall()
    assert [(c, json.loads(t)) for c, t in rows] == [("JP", ["rapide"]), ("", ["rapide"])]
