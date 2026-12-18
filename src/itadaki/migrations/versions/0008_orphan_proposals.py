"""Remove the proposals left by deleted recipes (R-RECIPE-01): they showed « ? » in the week. Data only.

Revision ID: 0008
Revises: 0007
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    proposals = sa.table(
        "proposals",
        sa.column("id", sa.Integer),
        sa.column("kind", sa.String),
        sa.column("recipe_id", sa.Integer),
        sa.column("draft", sa.Text),
    )
    slots = sa.table("slots", sa.column("proposal_id", sa.Integer))
    orphan = sa.select(proposals.c.id).where(
        proposals.c.kind == "recipe",
        proposals.c.recipe_id.is_(None),
        sa.or_(proposals.c.draft.is_(None), proposals.c.draft == "null"),
    )
    op.execute(slots.update().where(slots.c.proposal_id.in_(orphan)).values(proposal_id=None))
    op.execute(proposals.delete().where(proposals.c.id.in_(orphan.scalar_subquery())))


def downgrade() -> None:
    pass  # deleted rows cannot come back
