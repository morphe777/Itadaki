"""R-SHOP-08, R-SHOP-09: what is already bought on a list, and when its order was received.
R-IDEA-01: the photo of a dish idea.

Revision ID: 0036
Revises: 0035
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0036"
down_revision: str | None = "0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("shopping_items", sa.Column("bought", sa.Boolean(), nullable=False, server_default="0"))
    op.add_column("weeks", sa.Column("shopping_received_at", sa.DateTime(), nullable=True))
    op.add_column("ideas", sa.Column("photo", sa.String(80), nullable=False, server_default=""))


def downgrade() -> None:
    op.drop_column("ideas", "photo")
    op.drop_column("weeks", "shopping_received_at")
    op.drop_column("shopping_items", "bought")
