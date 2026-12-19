"""Discovery engine: stock of discoveries, its runs, original name and main foods of a recipe (R-DISC-01..05).

Revision ID: 0018
Revises: 0017
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0018"
down_revision: str | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("recipes") as batch:
        batch.add_column(sa.Column("original_name", sa.String(200), nullable=False, server_default=""))
        batch.add_column(sa.Column("main_starch", sa.String(16), nullable=False, server_default=""))
        batch.add_column(sa.Column("main_protein", sa.String(16), nullable=False, server_default=""))
    with op.batch_alter_table("proposals") as batch:
        batch.add_column(sa.Column("discovery_id", sa.Integer(), nullable=True))
    op.create_table(
        "discoveries",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("original_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("country", sa.String(2), nullable=False, server_default=""),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("recipe", sa.JSON(), nullable=True),
        sa.Column("source_url", sa.String(500), nullable=False, server_default=""),
        sa.Column("photo", sa.String(64), nullable=False, server_default=""),
        sa.Column("rating", sa.Float(), nullable=True),
        sa.Column("reviews", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("reason", sa.Text(), nullable=False, server_default=""),
        sa.Column("idea_id", sa.Integer(), sa.ForeignKey("ideas.id", ondelete="SET NULL"), nullable=True),
        sa.Column("recipe_id", sa.Integer(), sa.ForeignKey("recipes.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_discoveries_status", "discoveries", ["status"])
    op.create_table(
        "discovery_runs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("trigger", sa.String(8), nullable=False),
        sa.Column("requested", sa.Integer(), nullable=False),
        sa.Column("added", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("tried", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("step", sa.String(10), nullable=False, server_default=""),
        sa.Column("current", sa.String(200), nullable=False, server_default=""),
        sa.Column("log", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("error", sa.Text(), nullable=False, server_default=""),
        sa.Column("cancel_requested", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("discovery_runs")
    op.drop_table("discoveries")
    with op.batch_alter_table("proposals") as batch:
        batch.drop_column("discovery_id")
    with op.batch_alter_table("recipes") as batch:
        batch.drop_column("main_protein")
        batch.drop_column("main_starch")
        batch.drop_column("original_name")
