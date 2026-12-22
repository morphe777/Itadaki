"""One spelling per unit (R-UNIT-01) and per tag (R-TAG-01), a description on the recipes (R-DESC-01).

An unknown unit stays as it is: the form of the recipe says it. Merging the tags that look alike stays a choice.

Revision ID: 0027
Revises: 0026
"""

import re
import unicodedata
from collections.abc import Callable, Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op

revision: str = "0027"
down_revision: str | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UNITS = (
    *("g", "kg", "ml", "cl", "l", "c. à s.", "c. à c.", "pièce", "gousse", "tranche", "pincée", "sachet", "cube"),
    *("rouleau", "feuille", "filet", "bouquet"),
)
OTHERS = {"gr": "g", "gramme": "g", "kilo": "kg", "litre": "l", "pc": "pièce", "u": "pièce", "unite": "pièce"}
OTHERS |= {"cs": "c. à s.", "cas": "c. à s.", "cc": "c. à c.", "cac": "c. à c.", "rouleaux": "rouleau"}


def _fold(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.strip().lower().replace("œ", "oe").replace("æ", "ae"))
    return " ".join("".join(c for c in text if not unicodedata.combining(c)).split())


KNOWN = {_fold(u).rstrip("."): u for u in UNITS} | OTHERS


def _unit(unit: str, quantity: float | None) -> str:
    unit = " ".join((unit or "").split())
    if not unit:
        return "pièce" if quantity is not None else ""
    key = re.sub(r"\(e?[sx]\)", "", _fold(unit)).rstrip(". ")
    words = [w[:-1] if len(w) > 2 and w.endswith("s") else w for w in re.split(r"[\s.]+", key) if w]
    found = KNOWN.get(key) or KNOWN.get(" ".join(words))
    if found is None and (
        m := re.fullmatch(r"(?:c|cuil|cuill|cuiller|cuillere) (?:a )?(s|soupe|c|cafe)", " ".join(words))
    ):
        found = "c. à s." if m[1].startswith("s") else "c. à c."
    return found or unit


def _tags(names: list[str]) -> list[str]:
    out: dict[str, str] = {}
    for name in names:
        name = " ".join(name.split())
        if name:
            out.setdefault(_fold(name), name[:1].upper() + name[1:].lower())
    return list(out.values())


def _column(table: str, column: str, kind: Any, *more: str) -> sa.TableClause:
    return sa.table(table, sa.column("id", sa.Integer), sa.column(column, kind), *(sa.column(m) for m in more))


def _rewrite(conn: sa.Connection, table: sa.TableClause, column: str, tidy: Callable[..., Any], *more: str) -> None:
    """Every value of a column through tidy (value, then the other columns); only what changes is written."""
    for item, value, *rest in conn.execute(sa.select(table.c.id, table.c[column], *(table.c[m] for m in more))).all():
        if (new := tidy(value, *rest)) != value:
            conn.execute(table.update().where(table.c.id == item).values({column: new}))


def upgrade() -> None:
    conn = op.get_bind()
    op.add_column("recipes", sa.Column("description", sa.Text(), nullable=False, server_default=""))
    for name, quantity in (("recipe_ingredients", "quantity"), ("component_ingredients", "quantity_per_person")):
        _rewrite(conn, _column(name, "unit", sa.String, quantity), "unit", _unit, quantity)
    _rewrite(
        conn,
        _column("recipe_versions", "ingredients", sa.JSON),
        "ingredients",
        lambda rows: [{**x, "unit": _unit(x.get("unit") or "", x.get("quantity"))} for x in rows or []],
    )
    for name in ("recipes", "components"):
        _rewrite(conn, _column(name, "tags", sa.JSON), "tags", lambda names: _tags(names or []))


def downgrade() -> None:
    raise NotImplementedError("the former spellings are not kept: go back with a copy of the database")
