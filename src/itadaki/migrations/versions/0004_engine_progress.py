"""Engine run progress (R-ENG-02): current step, turn limit, start of the step.

Revision ID: 0004
Revises: 0003
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("engine_runs", schema=None) as batch_op:
        batch_op.add_column(sa.Column("step", sa.String(length=10), nullable=False, server_default=""))
        batch_op.add_column(sa.Column("max_turns", sa.Integer(), nullable=False, server_default="0"))
        batch_op.add_column(sa.Column("step_started_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("engine_runs", schema=None) as batch_op:
        batch_op.drop_column("step_started_at")
        batch_op.drop_column("max_turns")
        batch_op.drop_column("step")
