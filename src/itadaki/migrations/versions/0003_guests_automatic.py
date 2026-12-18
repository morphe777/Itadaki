"""Slot guests: NULL = automatic (R-WEEK-05).

Revision ID: 0003
Revises: 0002
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("slots", schema=None) as batch_op:
        batch_op.alter_column("guests", existing_type=sa.Integer(), nullable=True)
    # Weeks created by 0.1 copied the guests once, at creation: put them back on automatic.
    op.execute("UPDATE slots SET guests = NULL")


def downgrade() -> None:
    op.execute("UPDATE slots SET guests = 0 WHERE guests IS NULL")
    with op.batch_alter_table("slots", schema=None) as batch_op:
        batch_op.alter_column("guests", existing_type=sa.Integer(), nullable=False)
