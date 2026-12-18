"""Equipment is not a tag (R-EQUIP-03): a tag naming an item of the Administration list becomes equipment. Data only.

Revision ID: 0010
Revises: 0009
"""

import json
import unicodedata
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _key(name: str) -> str:
    text = unicodedata.normalize("NFKD", name.strip().lower())
    return " ".join("".join(c for c in text if not unicodedata.combining(c)).split())


def _load(value: object) -> list[str]:
    data = json.loads(value) if isinstance(value, str) else value
    return [str(x) for x in data] if isinstance(data, list) else []


def upgrade() -> None:
    conn = op.get_bind()
    row = conn.execute(sa.text("SELECT value FROM settings WHERE key = 'app_config'")).first()
    config = row[0] if row else {}
    config = json.loads(config) if isinstance(config, str) else (config or {})
    by_key: dict[str, str] = {}
    for item in config.get("equipment", []):
        by_key.setdefault(_key(item), item)
    if not by_key:
        return
    for name in ("recipes", "components"):
        table = sa.table(name, sa.column("id", sa.Integer), sa.column("tags", sa.JSON), sa.column("equipment", sa.JSON))
        for rid, tags, names in conn.execute(sa.select(table.c.id, table.c.tags, table.c.equipment)).all():
            tags, names = _load(tags), _load(names)
            moved = [by_key[_key(t)] for t in tags if _key(t) in by_key]
            if not moved:
                continue
            keys = {_key(n) for n in names}
            names += [m for m in dict.fromkeys(moved) if _key(m) not in keys]
            rest = [t for t in tags if _key(t) not in by_key]
            conn.execute(table.update().where(table.c.id == rid).values(tags=rest, equipment=names))


def downgrade() -> None:
    pass  # the tags moved cannot be told apart afterwards
