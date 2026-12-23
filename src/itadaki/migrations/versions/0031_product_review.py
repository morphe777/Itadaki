"""R-CLEAN-01: a product keeps what the AI proposes. R-INV-01: a product first seen among the missing articles of an
invoice had received the section of another one: it is to be classified again, unless the user has approved it.

Revision ID: 0031
Revises: 0030
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0031"
down_revision: str | None = "0030"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# The first price of a product is the one of the invoice that created it; bought = 0: it was missing.
WRONG_SECTION = """
UPDATE products SET section = '' WHERE source = 'invoice' AND status != 'approved' AND 0 = (
    SELECT p.bought FROM product_prices p JOIN product_offers o ON o.id = p.offer_id
    WHERE o.product_id = products.id AND p.invoice_id IS NOT NULL ORDER BY p.id LIMIT 1)
"""


def upgrade() -> None:
    op.add_column("products", sa.Column("review", sa.JSON(), nullable=False, server_default="{}"))
    op.add_column("products", sa.Column("reviewed_at", sa.DateTime(), nullable=True))
    op.execute(WRONG_SECTION)


def downgrade() -> None:
    op.drop_column("products", "reviewed_at")
    op.drop_column("products", "review")
