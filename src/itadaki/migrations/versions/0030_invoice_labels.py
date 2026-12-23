"""R-INV-01: the title of the next table is taken off the products it was added to by an invoice; the brand, which was
hidden by it, is found again.

Revision ID: 0030
Revises: 0029
"""

import re
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0030"
down_revision: str | None = "0029"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TITLE = " Qté Qté Prix Unit Prix Unit Remise TTC Montant"
NOT_BRAND = {"MG", "AOP", "AOC", "IGP", "ASC", "MSC", "UHT", "XL", "XXL"}


def clean(name: str) -> tuple[str, str]:
    """The name and the brand, in capitals at its end, as the import gives them."""
    words = name.removesuffix(TITLE).split()
    n = len(words)
    while n and re.fullmatch(r"[A-ZÀ-Ý0-9][A-ZÀ-Ý0-9.'’&-]*", words[n - 1]) and re.search(r"[A-ZÀ-Ý]", words[n - 1]):
        n -= 1
    while n < len(words) and words[n] in NOT_BRAND:
        n += 1
    return (" ".join(words[:n]), " ".join(words[n:])) if n else (" ".join(words), "")


def upgrade() -> None:
    db = op.get_bind()
    for i, name, brand in db.execute(sa.text("SELECT id, name, brand FROM products")).all():
        if name.endswith(TITLE):
            new, found = clean(name)
            db.execute(
                sa.text("UPDATE products SET name = :name, brand = :brand WHERE id = :id"),
                {"name": new, "brand": (brand or found)[:120], "id": i},
            )


def downgrade() -> None:
    pass
