"""R-VERSION-03: a version proposed by the AI that nobody has opened yet.

Revision ID: 0037
Revises: 0036
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0037"
down_revision: str | None = "0036"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("recipe_versions", sa.Column("unread", sa.Boolean(), nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("recipe_versions", "unread")
