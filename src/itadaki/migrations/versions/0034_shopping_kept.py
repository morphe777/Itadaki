"""R-SHOP-04: what is done by hand on a shopping list is kept when it is made again.

Revision ID: 0034
Revises: 0033
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0034"
down_revision: str | None = "0033"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("weeks", sa.Column("shopping_removed", sa.JSON(), nullable=False, server_default="{}"))
    op.add_column("shopping_items", sa.Column("key", sa.String(160), nullable=False, server_default=""))
    op.add_column("shopping_items", sa.Column("asked", sa.String(200), nullable=False, server_default=""))


def downgrade() -> None:
    op.drop_column("shopping_items", "asked")
    op.drop_column("shopping_items", "key")
    op.drop_column("weeks", "shopping_removed")
