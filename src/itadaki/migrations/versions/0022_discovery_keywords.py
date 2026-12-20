"""Keywords of the discovery engine, their combinations, the missing appliances (R-DISC-08..10, R-EQUIP-05).

Revision ID: 0022
Revises: 0021
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("discoveries") as batch:
        batch.add_column(sa.Column("missing_equipment", sa.JSON(), nullable=False, server_default="[]"))
    with op.batch_alter_table("discovery_runs") as batch:
        for name in ("keywords", "excluded", "combos"):
            batch.add_column(sa.Column(name, sa.JSON(), nullable=False, server_default="[]"))


def downgrade() -> None:
    with op.batch_alter_table("discovery_runs") as batch:
        for name in ("combos", "excluded", "keywords"):
            batch.drop_column(name)
    with op.batch_alter_table("discoveries") as batch:
        batch.drop_column("missing_equipment")
