"""Original titles in our alphabet (R-DISC-06): « 불고기 (Bulgogi) » becomes « Bulgogi ».

Revision ID: 0021
Revises: 0020
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from itadaki.domain.discovery import latin_title

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    conn = op.get_bind()
    for name in ("recipes", "discoveries"):
        table = sa.table(name, sa.column("id", sa.Integer), sa.column("original_name", sa.String))
        for row in conn.execute(sa.select(table.c.id, table.c.original_name)).all():
            if (title := latin_title(row.original_name)) != row.original_name:
                conn.execute(table.update().where(table.c.id == row.id).values(original_name=title))


def downgrade() -> None:
    """The former titles are not kept."""
