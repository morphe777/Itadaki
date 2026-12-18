"""Authentication: admin password (created at first launch), UI sessions, API bearer tokens."""

from __future__ import annotations

import hashlib
import logging
import secrets
from datetime import UTC, datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from itadaki.models import ApiToken, Setting, UiSession

log = logging.getLogger("itadaki.security")

PASSWORD_KEY = "admin_password"  # noqa: S105 - settings row name, not a password
SESSION_DAYS = 30
SESSION_COOKIE = "itadaki_session"
_hasher = PasswordHasher()


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


class SetupCode:
    """One-time code that protects the « Create the password » page (written to the container logs)."""

    def __init__(self) -> None:
        self.value: str | None = None

    def issue(self) -> None:
        self.value = secrets.token_hex(4).upper()
        log.warning("setup_code: %s (enter it on the « Create the password » page)", self.value)

    def consume(self, code: str) -> bool:
        ok = self.value is not None and secrets.compare_digest(self.value, code.strip().upper())
        if ok:
            self.value = None
        return ok


def has_password(db: Session) -> bool:
    return db.get(Setting, PASSWORD_KEY) is not None


def set_password(db: Session, password: str) -> None:
    db.merge(Setting(key=PASSWORD_KEY, value={"hash": _hasher.hash(password)}))


def check_password(db: Session, password: str) -> bool:
    row = db.get(Setting, PASSWORD_KEY)
    if row is None:
        return False
    try:
        return _hasher.verify(str(row.value["hash"]), password)
    except VerificationError:
        return False


def open_session(db: Session, now: datetime) -> str:
    token = secrets.token_urlsafe(32)
    db.add(UiSession(token_hash=sha256(token), created_at=now, expires_at=now + timedelta(days=SESSION_DAYS)))
    return token


def session_valid(db: Session, token: str, now: datetime) -> bool:
    row = db.get(UiSession, sha256(token))
    if row is None:
        return False
    expires = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=UTC)
    return expires > now


def close_session(db: Session, token: str) -> None:
    row = db.get(UiSession, sha256(token))
    if row is not None:
        db.delete(row)


def create_token(db: Session, name: str, scope: str) -> tuple[ApiToken, str]:
    raw = "itk_" + secrets.token_urlsafe(32)
    row = ApiToken(name=name, scope=scope, token_hash=sha256(raw))
    db.add(row)
    db.flush()
    return row, raw


def token_scope(db: Session, raw: str) -> str | None:
    """Read only: a GET never writes, so no « last used » timestamp is kept."""
    row = db.scalar(select(ApiToken).where(ApiToken.token_hash == sha256(raw)))
    return None if row is None else row.scope
