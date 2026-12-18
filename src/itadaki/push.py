"""Web Push notifications (R-PUSH-01), through the browser of each device (iPhone: the app added to the Home Screen).

VAPID keys are created once, at the first start, and kept in the database: the private key never leaves the server.
A device subscription that the push service reports gone (404, 410) is deleted.
"""

from __future__ import annotations

import base64
import json
import logging
from datetime import UTC, date, datetime, timedelta
from typing import Any
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from cryptography.hazmat.primitives import serialization
from py_vapid import Vapid02
from pywebpush import WebPushException, webpush
from sqlalchemy import select
from sqlalchemy.orm import Session

from itadaki.domain import reminder
from itadaki.models import PushSubscription, Setting

log = logging.getLogger(__name__)
PARIS = ZoneInfo("Europe/Paris")
VAPID_KEY = "vapid"
STATE_KEY = "rating_reminder"


def ensure_keys(db: Session) -> None:
    """Create the VAPID keys once (at startup: a GET never writes)."""
    if db.get(Setting, VAPID_KEY) is not None:
        return
    v = Vapid02()
    v.generate_keys()
    raw = v.public_key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    db.add(
        Setting(
            key=VAPID_KEY,
            value={
                "private_pem": v.private_pem().decode(),
                "public_key": base64.urlsafe_b64encode(raw).rstrip(b"=").decode(),
            },
        )
    )


def public_key(db: Session) -> str:
    row = db.get(Setting, VAPID_KEY)
    return str(row.value["public_key"]) if row else ""


def subscribe(db: Session, endpoint: str, p256dh: str, auth: str, origin: str) -> PushSubscription:
    sub = db.scalars(select(PushSubscription).where(PushSubscription.endpoint == endpoint)).first()
    if sub is None:
        sub = PushSubscription(endpoint=endpoint)
        db.add(sub)
    sub.p256dh, sub.auth, sub.origin = p256dh, auth, origin
    db.flush()
    return sub


def device_count(db: Session) -> int:
    return len(db.scalars(select(PushSubscription.id)).all())


def unsubscribe(db: Session, endpoint: str) -> None:
    sub = db.scalars(select(PushSubscription).where(PushSubscription.endpoint == endpoint)).first()
    if sub is not None:
        db.delete(sub)


def send_all(db: Session, title: str, body: str, url: str) -> tuple[int, list[str]]:
    """Send to every device. Returns the number delivered and the errors; gone subscriptions are deleted."""
    row = db.get(Setting, VAPID_KEY)
    if row is None:
        return 0, ["no VAPID keys"]
    vapid = Vapid02.from_pem(row.value["private_pem"].encode())
    data = json.dumps({"title": title, "body": body, "url": url}, ensure_ascii=False)
    delivered, errors = 0, []
    for sub in db.scalars(select(PushSubscription)).all():
        try:
            webpush(
                {"endpoint": sub.endpoint, "keys": {"p256dh": sub.p256dh, "auth": sub.auth}},
                data,
                vapid_private_key=vapid,
                # The « sub » claim: the address of this Itadaki, as seen by the browser that subscribed.
                vapid_claims={"sub": f"https://{urlsplit(sub.origin).hostname or 'localhost'}"},
                ttl=12 * 3600,
                timeout=15,
            )
            delivered += 1
        except WebPushException as exc:
            status = exc.response.status_code if exc.response is not None else None
            if status in (404, 410):
                log.info("push_subscription_gone", extra={"status": status})
                db.delete(sub)
            else:
                errors.append(f"push failed ({status or exc})")
    return delivered, errors


def state(db: Session) -> dict[str, Any]:
    row = db.get(Setting, STATE_KEY)
    return dict(row.value) if row else {"last_done": None, "last_attempt": None, "last_error": "", "last_sent": None}


def run_reminder(db: Session, now: datetime, hour: str, language: str, yesterday_labels: list[str]) -> bool:
    """R-PUSH-01: the morning reminder, when due. True when something was attempted."""
    st = state(db)
    now_paris = now.astimezone(PARIS)
    last_done = date.fromisoformat(st["last_done"]) if st.get("last_done") else None
    last_attempt = datetime.fromisoformat(st["last_attempt"]).astimezone(PARIS) if st.get("last_attempt") else None
    if not reminder.due(now_paris, hour, last_done, last_attempt):
        return False
    st["last_attempt"] = now.astimezone(UTC).isoformat()
    has_devices = db.scalars(select(PushSubscription)).first() is not None
    if not yesterday_labels or not has_devices:
        st["last_done"] = now_paris.date().isoformat()  # nothing to send: done for today
    else:
        title, body = reminder.message(yesterday_labels, language)
        delivered, errors = send_all(db, title, body, "/noter")
        if delivered:
            st["last_done"], st["last_error"] = now_paris.date().isoformat(), ""
            st["last_sent"] = now.astimezone(UTC).isoformat()
        else:
            st["last_error"] = errors[0] if errors else "no device reached"
            log.warning("rating_reminder_failed", extra={"error": st["last_error"]})
    db.merge(Setting(key=STATE_KEY, value=st))
    return True


def yesterday(now: datetime) -> date:
    return now.astimezone(PARIS).date() - timedelta(days=1)
