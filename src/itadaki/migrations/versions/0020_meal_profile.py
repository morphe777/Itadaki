"""Profile of a meal (R-WEEK-07): sport, treat, light.

Revision ID: 0020
Revises: 0019
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("slots") as batch:
        batch.add_column(sa.Column("profile", sa.String(8), nullable=False, server_default=""))


def downgrade() -> None:
    with op.batch_alter_table("slots") as batch:
        batch.drop_column("profile")
