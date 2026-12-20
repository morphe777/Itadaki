"""Effort of a recipe (R-EFFORT-01), leftovers of a meal (R-LEFT-01), profiles with a free id (R-WEEK-07).

Revision ID: 0024
Revises: 0023
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0024"
down_revision: str | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("recipes") as batch:
        batch.add_column(sa.Column("effort", sa.String(10), nullable=False, server_default=""))
    with op.batch_alter_table("slots") as batch:
        batch.add_column(sa.Column("leftovers", sa.Integer(), nullable=False, server_default="0"))
        batch.alter_column("profile", existing_type=sa.String(8), type_=sa.String(40), existing_nullable=False)


def downgrade() -> None:
    with op.batch_alter_table("slots") as batch:
        batch.alter_column("profile", existing_type=sa.String(40), type_=sa.String(8), existing_nullable=False)
        batch.drop_column("leftovers")
    with op.batch_alter_table("recipes") as batch:
        batch.drop_column("effort")
