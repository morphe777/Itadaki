"""R-LAST-07: groups of products that meet the same need, and how often they are bought.
R-CLEAN-02: each review of a product card is kept, with its proofs.

Revision ID: 0035
Revises: 0034
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0035"
down_revision: str | None = "0034"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Read until now without looking on the internet: they are to be reviewed. What waits for the user stays.
REVIEW_AGAIN = "UPDATE products SET reviewed_at = NULL WHERE review = '{}'"


def upgrade() -> None:
    op.create_table(
        "product_groups",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("name_key", sa.String(80), nullable=False, unique=True),
        sa.Column("every", sa.Integer(), nullable=True),
    )
    # Written by hand: SQLite takes a reference in ADD COLUMN, Alembic does not.
    op.execute("ALTER TABLE products ADD COLUMN group_id INTEGER REFERENCES product_groups(id) ON DELETE SET NULL")
    op.add_column("products", sa.Column("grouped", sa.Boolean(), nullable=False, server_default="0"))
    op.add_column("products", sa.Column("alone", sa.Boolean(), nullable=False, server_default="0"))
    op.add_column("products", sa.Column("every", sa.Integer(), nullable=True))
    op.add_column("products", sa.Column("checks", sa.Integer(), nullable=False, server_default="0"))
    op.create_table(
        "product_checks",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("product_id", sa.Integer(), sa.ForeignKey("products.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("result", sa.String(8), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False, server_default=""),
        sa.Column("changes", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("sources", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("decision", sa.String(8), nullable=False, server_default=""),
    )
    op.create_index("ix_product_checks_product_id", "product_checks", ["product_id"])
    op.add_column("product_runs", sa.Column("auto", sa.Boolean(), nullable=False, server_default="0"))
    op.execute(REVIEW_AGAIN)


def downgrade() -> None:
    op.drop_column("product_runs", "auto")
    op.drop_table("product_checks")
    with op.batch_alter_table("products") as t:
        for column in ("checks", "every", "alone", "grouped", "group_id"):
            t.drop_column(column)
    op.drop_table("product_groups")
