"""Kitchen equipment: R-EQUIP-01 (spelling of the list), R-EQUIP-02 (list without duplicates)."""

from __future__ import annotations

import json
import sqlite3

from itadaki.domain.equipment import spell, unique
from tests.test_api import configure


def test_R_EQUIP_02_list_has_no_empty_item_nor_duplicate():
    assert unique(["Four", " four ", "", "Wok", "Fóur", "  Robot   cuiseur "]) == ["Four", "Wok", "Robot cuiseur"]


def test_R_EQUIP_01_items_take_the_spelling_of_the_list():
    assert spell(["four", "WOK", "Plancha", "fóur"], ["Four", "Wok"]) == ["Four", "Wok", "Plancha"]
    assert spell([], ["Four"]) == []


def test_R_EQUIP_01_recipes_and_components_follow_the_list(client):
    cfg = configure(client, equipment=["Four", "four", "Wok"])
    assert cfg["equipment"] == ["Four", "Wok"]
    rid = client.post("/api/recipes", json={"name": "Gratin", "equipment": ["four", "Plancha"]}).json()["id"]
    assert client.get(f"/api/recipes/{rid}").json()["equipment"] == ["Four", "Plancha"]  # unknown: kept
    comp = client.post("/api/components", json={"name": "Riz", "category": "starch", "equipment": ["WOK"]}).json()
    assert comp["equipment"] == ["Wok"]
    # The list spelling changes: every recipe follows.
    configure(client, equipment=["FOUR", "Wok", "Plancha"])
    assert client.get(f"/api/recipes/{rid}").json()["equipment"] == ["FOUR", "Plancha"]


def test_R_EQUIP_01_migration_respells_existing_recipes(tmp_path):
    from alembic import command
    from alembic.config import Config

    from itadaki.db import MIGRATIONS_DIR, make_engine

    engine = make_engine(tmp_path / "m.db")
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "0006")
        conn.exec_driver_sql(
            "INSERT INTO settings (key, value) VALUES ('app_config', ?)", (json.dumps({"equipment": ["Four"]}),)
        )
        conn.exec_driver_sql(
            "INSERT INTO recipes (id, name, base_servings, steps, tags, equipment, status, notes, source_url, origin, "
            "photo, created_at, updated_at) VALUES (1, 'Gratin', 4, '[]', '[]', ?, 'validated', '', '', 'manual', '', "
            "'2026-12-21 09:00:00', '2026-12-21 09:00:00')",
            (json.dumps(["four", "Four ", "Plancha"]),),
        )
        command.upgrade(cfg, "head")
    rows = sqlite3.connect(tmp_path / "m.db").execute("SELECT equipment FROM recipes").fetchall()
    assert json.loads(rows[0][0]) == ["Four", "Plancha"]

