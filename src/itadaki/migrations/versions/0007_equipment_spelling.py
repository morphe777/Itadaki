"""Equipment of recipes and components written as in the Administration list (R-EQUIP-01). Data only.

Revision ID: 0007
Revises: 0006
"""

import json
import unicodedata
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _key(name: str) -> str:
    text = unicodedata.normalize("NFKD", name.strip().lower())
    return " ".join("".join(c for c in text if not unicodedata.combining(c)).split())


def _spell(names: list[str], by_key: dict[str, str]) -> list[str]:
    seen: set[str] = set()
    out = []
    for name in names:
        key = _key(name)
        if key and key not in seen:
            seen.add(key)
            out.append(by_key.get(key, " ".join(name.split())))
    return out


def upgrade() -> None:
    conn = op.get_bind()
    row = conn.execute(sa.text("SELECT value FROM settings WHERE key = 'app_config'")).first()
    config = row[0] if row else {}
    config = json.loads(config) if isinstance(config, str) else (config or {})
    by_key: dict[str, str] = {}
    for item in config.get("equipment", []):
        by_key.setdefault(_key(item), item)
    for name in ("recipes", "components"):
        table = sa.table(name, sa.column("id", sa.Integer), sa.column("equipment", sa.JSON))
        for rid, names in conn.execute(sa.select(table.c.id, table.c.equipment)).all():
            names = json.loads(names) if isinstance(names, str) else (names or [])
            spelled = _spell(names, by_key)
            if spelled != names:
                conn.execute(table.update().where(table.c.id == rid).values(equipment=spelled))


def downgrade() -> None:
    pass  # spelling only: nothing to undo
