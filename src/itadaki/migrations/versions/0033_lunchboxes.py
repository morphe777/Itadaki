"""R-LEFT-02: lunches taken to work. R-SPEND-02: the weight of what is weighed, to compare its price.

Revision ID: 0033
Revises: 0032
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0033"
down_revision: str | None = "0032"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("slots", sa.Column("lunchboxes", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("product_prices", sa.Column("grams", sa.Float(), nullable=True))


def downgrade() -> None:
    op.drop_column("product_prices", "grams")
    op.drop_column("slots", "lunchboxes")
