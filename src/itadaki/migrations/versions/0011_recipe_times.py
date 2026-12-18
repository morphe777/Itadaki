"""Preparation and cooking times of a recipe (R-TIME-01), unknown for existing recipes.

Revision ID: 0011
Revises: 0010
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("recipes") as batch:
        batch.add_column(sa.Column("prep_minutes", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("cook_minutes", sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("recipes") as batch:
        batch.drop_column("cook_minutes")
        batch.drop_column("prep_minutes")
