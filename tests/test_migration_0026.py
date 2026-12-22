"""Migration 0026: nothing of the former version is lost (R-RATE-01, R-DISC-01, R-PLATE-04)."""

from __future__ import annotations

import json
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Connection, text

from itadaki.db import MIGRATIONS_DIR, make_engine

DRAFT = {
    "name": "Bibimbap",
    "base_servings": 2,
    "ingredients": [{"name": "Riz", "quantity": 200, "unit": "g", "detail": ""}],
    "steps": ["Cuire.", "Servir."],
    "tags": ["riz"],
    "equipment": [],
    "prep_minutes": 20,
    "cook_minutes": 10,
    "effort": "normal",
    "tips": "Plus de sauce.",
}


def insert(conn: Connection, table: str, **values: Any) -> None:
    """The smallest row the table takes: a required column without a default gets a neutral value."""
    for _, name, kind, required, default, key in conn.execute(text(f"PRAGMA table_info({table})")).all():
        if required and default is None and not key and name not in values:
            neutral = {
                "JSON": "[]",
                "INTEGER": 1,
                "BOOLEAN": 0,
                "DATETIME": "2026-12-19 00:00:00",
                "DATE": "2026-12-15",
            }
            values[name] = neutral.get(kind, "")
    marks = ", ".join(f":{k}" for k in values)
    conn.execute(text(f"INSERT INTO {table} ({', '.join(values)}) VALUES ({marks})"), values)


@pytest.fixture
def conn(tmp_path):
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    with make_engine(tmp_path / "m.db").begin() as c:
        cfg.attributes["connection"] = c
        command.upgrade(cfg, "0025")
        c.info["up"] = lambda: command.upgrade(cfg, "head")
        yield c


def test_R_RATE_01_former_statuses_and_ratings(conn):
    rows = [("validated", ""), ("validated", "good"), ("validated", "again"), ("to_test", ""), ("failed", "failed")]
    for n, (status, rating) in enumerate(rows, 1):
        insert(conn, "recipes", id=n, name=f"R{n}", status=status, last_rating=rating)
    insert(conn, "recipe_ingredients", recipe_id=1, name="Riz")
    conn.info["up"]()
    found = conn.execute(text("SELECT status FROM recipes ORDER BY id")).scalars().all()
    assert found == ["again", "improve", "again", "discovery", "failed"]
    assert conn.execute(text("SELECT count(*) FROM recipe_ingredients")).scalar() == 1


def test_R_DISC_01_the_stock_and_the_weeks_keep_their_dishes(conn):
    insert(conn, "ideas", id=1, name="Bibimbap")
    insert(
        conn, "discoveries", id=7, name="Bibimbap", status="ready", recipe=json.dumps(DRAFT), photo="0-aa.jpg",
        rating=4.6, reviews=120, source_url="https://r.example.test/1", country="KR", idea_id=1,
    )  # fmt: skip
    insert(conn, "discoveries", id=8, name="Refusé", status="rejected", recipe=json.dumps(DRAFT))
    insert(conn, "weeks", id=1)
    common = {"week_id": 1, "kind": "recipe", "source": "new", "component_ids": "[]"}
    insert(conn, "proposals", id=1, status="proposed", bonus=0, draft=json.dumps(DRAFT), discovery_id=7, **common)
    insert(conn, "proposals", id=2, status="proposed", bonus=1, draft=json.dumps(DRAFT), discovery_id=7, **common)
    old = json.dumps({**DRAFT, "name": "Vieux"})
    insert(conn, "proposals", id=3, status="proposed", bonus=0, draft=old, **common)
    conn.info["up"]()
    r = conn.execute(text("SELECT * FROM recipes ORDER BY id")).mappings().all()
    assert [(x["name"], x["status"]) for x in r] == [("Bibimbap", "discovery"), ("Vieux", "discovery")]
    first = r[0]
    assert (first["photo"], first["source_rating"], first["source_reviews"]) == ("0-aa.jpg", 4.6, 120)
    assert (first["country"], first["notes"], first["prep_minutes"]) == ("KR", "Plus de sauce.", 20)
    lines = conn.execute(text("SELECT recipe_id, name, quantity FROM recipe_ingredients ORDER BY id")).all()
    assert lines == [(first["id"], "Riz", 200), (r[1]["id"], "Riz", 200)]
    kept = conn.execute(text("SELECT id, recipe_id FROM proposals ORDER BY id")).all()
    assert kept == [(1, first["id"]), (3, r[1]["id"])]  # the extra idea is gone
    assert conn.execute(text("SELECT recipe_id FROM ideas")).scalar() == first["id"]
    assert conn.execute(text("SELECT name, status FROM discoveries ORDER BY id")).all() == [
        ("Bibimbap", "used"),
        ("Refusé", "rejected"),
    ]


def test_R_DISC_02_former_drafts_make_no_double_and_a_rejected_one_stays_out(conn):
    insert(conn, "recipes", id=1, name="Bibimbap", status="validated")
    insert(conn, "weeks", id=1)
    common = {"week_id": 1, "kind": "recipe", "source": "new", "component_ids": "[]", "bonus": 0}
    for n, (name, status) in enumerate(
        [("bibimbap", "kept"), ("Vieux", "kept"), ("Vieux", "proposed"), ("Non", "rejected")], 1
    ):
        insert(conn, "proposals", id=n, status=status, draft=json.dumps({**DRAFT, "name": name}), **common)
    conn.info["up"]()
    found = conn.execute(text("SELECT name, status FROM recipes ORDER BY id")).all()
    assert found == [("Bibimbap", "again"), ("Vieux", "discovery"), ("Non", "failed")]
    kept = conn.execute(text("SELECT recipe_id FROM proposals ORDER BY id")).scalars().all()
    assert kept == [1, 2, 2, 3]


def test_R_PLATE_04_rated_plates_and_the_share_of_plates(conn):
    for n in (1, 2, 3):
        insert(conn, "components", id=n, name=f"C{n}", category="starch")
    insert(conn, "weeks", id=1)
    plates = [
        ("[3, 1, 2]", "failed", "2026-12-01"),
        ("[1, 2, 3]", "again", "2026-12-08"),
        ("[1, 99]", "again", "2026-12-09"),
    ]
    for n, (ids, rating, at) in enumerate(plates, 1):
        insert(
            conn, "proposals", id=n, week_id=1, kind="plate", component_ids=ids, status="kept", source="plate", bonus=0
        )
        insert(conn, "slots", id=n, week_id=1, position=n, proposal_id=n, rating=rating, rated_at=f"{at} 00:00:00")
    config = json.dumps({"plates_per_week": 7, "slot_count": 14, "bonus_count": 5, "city": "Lyon"})
    insert(conn, "settings", key="app_config", value=config)
    conn.info["up"]()
    found = conn.execute(text("SELECT key, component_ids, status FROM plates")).all()
    assert found == [("1-2-3", "[1, 2, 3]", "again")]  # the last rating; a deleted component: no plate
    cfg = json.loads(conn.execute(text("SELECT value FROM settings")).scalar())
    assert cfg == {"slot_count": 14, "city": "Lyon", "plates_percent": 50}
