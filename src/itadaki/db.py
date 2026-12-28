"""SQLite engine, sessions and schema migrations (Alembic)."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.orm import Session, sessionmaker

MIGRATIONS_DIR = Path(__file__).parent / "migrations"


def make_engine(db_path: Path) -> Engine:
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})

    @event.listens_for(engine, "connect")
    def _pragmas(dbapi_conn, _record):  # type: ignore[no-untyped-def]
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.execute("PRAGMA journal_mode=WAL")
        cur.execute("PRAGMA busy_timeout=5000")
        cur.close()

    return engine


def one_moment(db: Session) -> None:
    """Everything read after this comes from the same moment. The sqlite3 module opens a transaction only to write:
    without it, two reads of one call may see the database before and after what the engine writes."""
    if not db.connection().connection.driver_connection.in_transaction:  # type: ignore[union-attr]
        db.execute(text("BEGIN"))


def write_alone(db: Session) -> None:
    """From here to the end of the call, nobody else writes: what is read after this cannot be created twice."""
    if not db.connection().connection.driver_connection.in_transaction:  # type: ignore[union-attr]
        db.execute(text("BEGIN IMMEDIATE"))


def migrate(engine: Engine) -> None:
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "head")


class Database:
    def __init__(self, db_path: Path) -> None:
        self.engine = make_engine(db_path)
        self.sessions = sessionmaker(self.engine, expire_on_commit=False)

    def transaction(self) -> Iterator[Session]:
        """One API call = one transaction: commit on success, rollback on any error."""
        with self.sessions.begin() as session:
            yield session
