"""Country of a recipe (R-COUNTRY-01): a column of its own; tags naming a country move to it.

Revision ID: 0009
Revises: 0008
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from itadaki.domain.country import split_country

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("recipes", schema=None) as batch_op:
        batch_op.add_column(sa.Column("country", sa.String(length=2), nullable=False, server_default=""))
    recipes = sa.table("recipes", sa.column("id", sa.Integer), sa.column("tags", sa.JSON), sa.column("country"))
    conn = op.get_bind()
    for rid, tags in conn.execute(sa.select(recipes.c.id, recipes.c.tags)).all():
        tags = json.loads(tags) if isinstance(tags, str) else (tags or [])
        country, rest = split_country("", tags)
        if country:
            conn.execute(recipes.update().where(recipes.c.id == rid).values(country=country, tags=rest))


def downgrade() -> None:
    with op.batch_alter_table("recipes", schema=None) as batch_op:
        batch_op.drop_column("country")
