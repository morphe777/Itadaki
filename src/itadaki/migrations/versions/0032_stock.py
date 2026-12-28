"""R-LAST: what lasts for weeks. An ingredient may be said to last or not; the answers to « Is there any left? ».

Revision ID: 0032
Revises: 0031
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0032"
down_revision: str | None = "0031"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("ingredient_infos", sa.Column("lasting", sa.Boolean(), nullable=True))
    op.create_table(
        "stock_answers",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("week_id", sa.Integer(), sa.ForeignKey("weeks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name_key", sa.String(160), nullable=False),
        sa.Column("left", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("week_id", "name_key"),
    )
    op.create_index("ix_stock_answers_name_key", "stock_answers", ["name_key"])


def downgrade() -> None:
    op.drop_table("stock_answers")
    op.drop_column("ingredient_infos", "lasting")
