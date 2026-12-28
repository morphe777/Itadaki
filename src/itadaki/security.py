"""Authentication: admin password (created at first launch), UI sessions, API bearer tokens."""

from __future__ import annotations

import hashlib
import logging
import secrets
import threading
from datetime import UTC, datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from itadaki.models import ApiToken, Setting, UiSession

log = logging.getLogger("itadaki.security")

PASSWORD_KEY = "admin_password"  # noqa: S105 - settings row name, not a password
SESSION_DAYS = 30
SESSION_COOKIE = "itadaki_session"
MAX_ATTEMPTS = 5  # R-AUTH-01
REST = timedelta(minutes=1)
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


class Attempts:
    """R-AUTH-01: five wrong passwords in a row, then a minute during which none is looked at. One count for everybody:
    behind a proxy, the address of the caller is only what the caller says. Open sessions are not concerned."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._count = 0
        self._until: datetime | None = None

    def begin(self, now: datetime) -> int:
        """Counts an attempt before the password is looked at, so that many at once are counted too. Returns the
        seconds to wait, 0 when it may be looked at."""
        with self._lock:
            if self._until is not None and now < self._until:
                return max(1, round((self._until - now).total_seconds()))
            self._until = None
            self._count += 1
            if self._count >= MAX_ATTEMPTS:
                self._count, self._until = 0, now + REST
            return 0

    def succeeded(self) -> None:
        with self._lock:
            self._count, self._until = 0, None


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
    db.execute(delete(UiSession).where(UiSession.expires_at <= now))  # those that are over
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


def other_sessions(db: Session, token: str, now: datetime) -> int:
    """R-AUTH-02: how many other browsers are logged in."""
    others = select(func.count()).where(UiSession.token_hash != sha256(token), UiSession.expires_at > now)
    return db.scalar(others) or 0


def close_other_sessions(db: Session, token: str, now: datetime) -> int:
    """R-AUTH-02: this browser stays logged in, no other does. Returns how many were."""
    count = other_sessions(db, token, now)
    db.execute(delete(UiSession).where(UiSession.token_hash != sha256(token)))
    return count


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
