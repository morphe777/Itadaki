"""R-PHOTO-05: a product has a photo of its own. Those Open Food Facts did not know are asked again: hygiene and
household products are looked for too.

Revision ID: 0029
Revises: 0028
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0029"
down_revision: str | None = "0028"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("products", sa.Column("photo", sa.String(64), nullable=False, server_default=""))
    op.execute("UPDATE products SET facts_at = NULL WHERE facts = '{}'")


def downgrade() -> None:
    op.drop_column("products", "photo")
