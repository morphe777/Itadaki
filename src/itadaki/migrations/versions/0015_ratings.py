"""Meal ratings (R-RATE-01).

Revision ID: 0015
Revises: 0014
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("slots") as batch:
        batch.add_column(sa.Column("rating", sa.String(8), nullable=False, server_default=""))
        batch.add_column(sa.Column("rating_comment", sa.Text(), nullable=False, server_default=""))
        batch.add_column(sa.Column("rated_at", sa.DateTime(timezone=True), nullable=True))
    with op.batch_alter_table("recipes") as batch:
        batch.add_column(sa.Column("last_rating", sa.String(8), nullable=False, server_default=""))


def downgrade() -> None:
    with op.batch_alter_table("recipes") as batch:
        batch.drop_column("last_rating")
    with op.batch_alter_table("slots") as batch:
        batch.drop_column("rated_at")
        batch.drop_column("rating_comment")
        batch.drop_column("rating")
