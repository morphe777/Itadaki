"""One status per recipe (its last rating, or a discovery), discoveries in the recipes, known plates, no more extra
ideas (R-RATE-01, R-DISC-01, R-PLATE-04, R-MENU-02).

Revision ID: 0026
Revises: 0025
"""

import json
from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NOW = "2026-12-22 00:00:00.000000"


def _add_recipe(conn: sa.Connection, data: dict[str, Any], extra: dict[str, Any]) -> int:
    """A recipe from the JSON of a discovery; extra: what the discovery knows besides."""
    values = {
        "name": str(data.get("name") or "?")[:200],
        "base_servings": data.get("base_servings") or 4,
        "steps": json.dumps(data.get("steps") or [], ensure_ascii=False),
        "tags": json.dumps(data.get("tags") or [], ensure_ascii=False),
        "equipment": json.dumps(data.get("equipment") or [], ensure_ascii=False),
        "status": "discovery",
        "notes": data.get("tips") or "",
        "source_url": "",
        "origin": "discovery",
        "photo": "",
        "country": str(data.get("country") or "")[:2],
        "prep_minutes": data.get("prep_minutes"),
        "cook_minutes": data.get("cook_minutes"),
        "effort": data.get("effort") or "",
        "original_name": str(data.get("original_name") or "")[:200],
        "created_at": NOW,
        "updated_at": NOW,
        **extra,
    }
    table = sa.table("recipes", *(sa.column(k) for k in values))
    recipe_id = conn.execute(sa.insert(table).values(values)).lastrowid
    for n, i in enumerate(data.get("ingredients") or []):
        conn.execute(
            sa.text(
                "INSERT INTO recipe_ingredients (recipe_id, position, name, quantity, unit, detail) "
                "VALUES (:r, :n, :name, :q, :u, :d)"
            ),
            {
                "r": recipe_id,
                "n": n,
                "name": str(i.get("name") or "")[:120],
                "q": i.get("quantity"),
                "u": str(i.get("unit") or "")[:24],
                "d": str(i.get("detail") or "")[:160],
            },
        )
    return int(recipe_id)


def _discoveries(conn: sa.Connection) -> None:
    """The stock enters the recipes, and so do the drafts of the weeks."""
    rows = conn.execute(sa.text("SELECT * FROM discoveries WHERE status = 'ready' ORDER BY id")).mappings().all()
    for d in rows:
        data = json.loads(d["recipe"] or "null") or {"name": d["name"]}
        extra = {
            "name": d["name"],
            "original_name": d["original_name"],
            "country": data.get("country") or d["country"],
            "source_url": d["source_url"],
            "photo": d["photo"],
            "source_rating": d["rating"],
            "source_reviews": d["reviews"],
            "created_at": d["created_at"],
        }
        recipe_id = _add_recipe(conn, data, {**extra, "country": str(extra["country"] or "")[:2]})
        conn.execute(
            sa.text("UPDATE discoveries SET status = 'used', recipe_id = :r WHERE id = :d"),
            {"r": recipe_id, "d": d["id"]},
        )
        if d["idea_id"]:
            conn.execute(
                sa.text("UPDATE ideas SET recipe_id = :r WHERE id = :i AND recipe_id IS NULL"),
                {"r": recipe_id, "i": d["idea_id"]},
            )
    conn.execute(
        sa.text(
            "UPDATE recipes SET source_rating = (SELECT rating FROM discoveries d WHERE d.recipe_id = recipes.id), "
            "source_reviews = COALESCE((SELECT reviews FROM discoveries d WHERE d.recipe_id = recipes.id), 0) "
            "WHERE id IN (SELECT recipe_id FROM discoveries WHERE recipe_id IS NOT NULL)"
        )
    )
    # A proposal pointed to its discovery: it now points to the recipe.
    conn.execute(
        sa.text(
            "UPDATE proposals SET recipe_id = "
            "(SELECT recipe_id FROM discoveries d WHERE d.id = proposals.discovery_id) "
            "WHERE kind = 'recipe' AND recipe_id IS NULL AND discovery_id IS NOT NULL"
        )
    )
    drafts = conn.execute(
        sa.text(
            "SELECT id, draft, status FROM proposals "
            "WHERE kind = 'recipe' AND recipe_id IS NULL AND discovery_id IS NULL "
            "AND draft IS NOT NULL AND draft <> 'null' ORDER BY id"
        )
    ).all()
    known = conn.execute(sa.text("SELECT id, name FROM recipes ORDER BY id DESC"))
    names = {str(n).casefold(): i for i, n in known}
    for proposal_id, draft, status in drafts:  # menus made before 0.5
        data = json.loads(draft)
        name = str(data.get("name") or "?")[:200].casefold()
        # The same dish proposed twice is one recipe; one the family rejected never comes back (R-DISC-02).
        if name not in names:
            names[name] = _add_recipe(conn, data, {"status": "failed" if status == "rejected" else "discovery"})
        recipe_id = names[name]
        conn.execute(sa.text("UPDATE proposals SET recipe_id = :r WHERE id = :p"), {"r": recipe_id, "p": proposal_id})


def _plates(conn: sa.Connection) -> None:
    """R-PLATE-04: the plates already rated, the last rating of each combination wins."""
    rows = conn.execute(
        sa.text(
            "SELECT p.component_ids, s.rating, s.rated_at FROM slots s JOIN proposals p ON p.id = s.proposal_id "
            "WHERE p.kind = 'plate' AND s.rating <> '' ORDER BY s.rated_at, s.id"
        )
    ).all()
    plates: dict[str, dict[str, Any]] = {}
    components = set(conn.execute(sa.text("SELECT id FROM components")).scalars())
    for ids, rating, rated_at in rows:
        chosen = sorted(json.loads(ids))
        if not chosen or not components.issuperset(chosen):
            continue  # a component was deleted since
        key = "-".join(map(str, chosen))
        plates[key] = {"k": key, "ids": json.dumps(chosen), "s": rating, "at": rated_at or NOW}
    for values in plates.values():
        conn.execute(
            sa.text(
                "INSERT INTO plates (key, component_ids, status, photo, updated_at) VALUES (:k, :ids, :s, '', :at)"
            ),
            values,
        )


def _settings(conn: sa.Connection) -> None:
    """R-MENU-02: the number of plates a week becomes a share; the former default (5) becomes « the AI decides »."""
    row = conn.execute(sa.text("SELECT value FROM settings WHERE key = 'app_config'")).scalar()
    if row is None:
        return
    cfg = json.loads(row) if isinstance(row, str) else row
    plates = cfg.pop("plates_per_week", None)
    if plates is not None and plates != 5:
        cfg["plates_percent"] = min(100, round(100 * plates / max(cfg.get("slot_count") or 14, 1)))
    for gone in ("ideas_total", "bonus_count"):
        cfg.pop(gone, None)
    conn.execute(
        sa.text("UPDATE settings SET value = :v WHERE key = 'app_config'"), {"v": json.dumps(cfg, ensure_ascii=False)}
    )


def upgrade() -> None:
    conn = op.get_bind()
    # Plain ALTER TABLE only: a table built again would take its linked rows away with it.
    op.add_column("recipes", sa.Column("source_rating", sa.Float(), nullable=True))
    op.add_column("recipes", sa.Column("source_reviews", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("recipes", sa.Column("to_change", sa.Text(), nullable=False, server_default=""))
    for table in ("components", "ideas"):
        op.add_column(table, sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=NOW))
    op.create_table(
        "plates",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("key", sa.String(200), nullable=False, unique=True),
        sa.Column("component_ids", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("photo", sa.String(64), nullable=False, server_default=""),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    # The status of a recipe is its last rating. One validated without any rating was known: « to make again ».
    conn.execute(
        sa.text(
            "UPDATE recipes SET status = CASE WHEN status = 'failed' THEN 'failed' "
            "WHEN status = 'to_test' THEN 'discovery' WHEN last_rating = 'good' THEN 'improve' ELSE 'again' END"
        )
    )
    conn.execute(sa.text("UPDATE slots SET rating = 'improve' WHERE rating = 'good'"))
    conn.execute(sa.text("UPDATE recipe_versions SET rating = 'improve' WHERE rating = 'good'"))
    _discoveries(conn)
    _plates(conn)
    _settings(conn)
    # Extra ideas never chosen, and dishes whose recipe is gone.
    conn.execute(
        sa.text(
            "UPDATE slots SET proposal_id = NULL WHERE proposal_id IN (SELECT id FROM proposals "
            "WHERE (bonus AND status = 'proposed') OR (kind = 'recipe' AND recipe_id IS NULL))"
        )
    )
    conn.execute(
        sa.text(
            "DELETE FROM proposals WHERE (bonus AND status = 'proposed') OR (kind = 'recipe' AND recipe_id IS NULL)"
        )
    )
    for table, columns in (
        ("recipes", ("last_rating",)),
        ("proposals", ("bonus", "draft", "discovery_id")),
        ("discoveries", ("recipe", "source_url", "photo", "rating", "reviews")),
    ):
        for column in columns:
            conn.execute(sa.text(f"ALTER TABLE {table} DROP COLUMN {column}"))


def downgrade() -> None:
    raise NotImplementedError("the discoveries are now recipes: go back with a copy of the database")
