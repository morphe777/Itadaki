"""The keywords behind the dish being worked on, shown while a discovery search runs (R-DISC-12).

Revision ID: 0023
Revises: 0022
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0023"
down_revision: str | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("discovery_runs") as batch:
        batch.add_column(sa.Column("current_words", sa.JSON(), nullable=False, server_default="[]"))


def downgrade() -> None:
    with op.batch_alter_table("discovery_runs") as batch:
        batch.drop_column("current_words")
