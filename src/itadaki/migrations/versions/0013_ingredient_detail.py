"""Ingredient detail (R-ING-01): « Carotte en julienne » becomes « Carotte » + « en julienne ».

Revision ID: 0013
Revises: 0012
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from itadaki.domain.ingredients import split_detail

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("recipe_ingredients", "component_ingredients")


def _table(name: str) -> sa.TableClause:
    return sa.table(name, sa.column("id", sa.Integer), sa.column("name", sa.String), sa.column("detail", sa.String))


def upgrade() -> None:
    conn = op.get_bind()
    for table in _TABLES:
        with op.batch_alter_table(table) as batch:
            batch.add_column(sa.Column("detail", sa.String(160), nullable=False, server_default=""))
        t = _table(table)
        for row_id, name in conn.execute(sa.select(t.c.id, t.c.name)).all():
            new_name, detail = split_detail(name)
            if detail:
                conn.execute(sa.update(t).where(t.c.id == row_id).values(name=new_name, detail=detail))


def downgrade() -> None:
    conn = op.get_bind()
    for table in _TABLES:
        t = _table(table)
        conn.execute(sa.update(t).where(t.c.detail != "").values(name=t.c.name + " " + t.c.detail))
        with op.batch_alter_table(table) as batch:
            batch.drop_column("detail")
