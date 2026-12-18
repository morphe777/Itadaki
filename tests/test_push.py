"""R-PUSH-01: morning rating reminder by Web Push."""

from __future__ import annotations

from datetime import UTC, date, datetime

import pytest

from itadaki import push
from itadaki.domain.reminder import due, message, parse_hour
from itadaki.services import unrated_labels_of_day
from tests.conftest import seed
from tests.test_ratings import past_week_with

PARIS_9 = datetime(2026, 12, 21, 9, 0)  # naive values below are Paris time


def test_R_PUSH_01_due_after_the_hour_once_a_day_retried_every_15_min():
    assert due(PARIS_9, "09:00", None, None)
    assert not due(datetime(2026, 12, 21, 8, 59), "09:00", None, None)
    assert not due(PARIS_9, "09:00", date(2026, 12, 21), None)  # done today
    assert due(PARIS_9, "09:00", date(2026, 12, 20), None)
    assert not due(PARIS_9, "", None, None)  # reminder off
    assert not due(datetime(2026, 12, 21, 9, 10), "09:00", None, datetime(2026, 12, 21, 9, 0))
    assert due(datetime(2026, 12, 21, 9, 15), "09:00", None, datetime(2026, 12, 21, 9, 0))


def test_R_PUSH_01_hour_and_message():
    assert parse_hour("07:30").hour == 7 and parse_hour("bad") is None
    assert message(["Hachis"], "fr")[1] == "Comment était « Hachis » hier ? À noter en deux taps."
    assert message(["A", "B"], "fr")[1] == "2 repas d'hier à noter, en deux taps."


def test_R_PUSH_01_keys_are_created_once_and_the_private_key_never_shown(client, app):
    key = client.get("/api/push/key").json()["public_key"]
    assert len(key) == 87  # 65 bytes, base64url without padding
    assert client.get("/api/push/key").json()["public_key"] == key
    assert "PRIVATE" not in str(client.get("/api/push/status").json())


SUB = {"endpoint": "https://push.example.test/abc", "keys": {"p256dh": "BPk", "auth": "xyz"}}


def test_R_PUSH_01_subscribe_unsubscribe(client):
    assert client.post("/api/push/subscriptions", json=SUB).json()["devices"] == 1
    assert client.post("/api/push/subscriptions", json=SUB).json()["devices"] == 1  # same device
    bad = {**SUB, "endpoint": "http://push.example.test/abc"}
    assert client.post("/api/push/subscriptions", json=bad).status_code == 422
    assert client.post("/api/push/unsubscribe", json={"endpoint": SUB["endpoint"]}).json()["devices"] == 0


def test_R_PUSH_01_push_needs_the_ui(client):
    write = client.post("/api/tokens", json={"name": "bot", "scope": "write"}).json()["token"]
    client.post("/api/auth/logout")
    h = {"authorization": f"Bearer {write}"}
    assert client.post("/api/push/subscriptions", json=SUB, headers=h).status_code == 403


class _Gone:
    status_code = 410


@pytest.fixture
def sent(monkeypatch):
    calls: list[dict] = []

    def fake(subscription_info, data, **kw):
        calls.append({"to": subscription_info["endpoint"], "data": data, "sub": kw["vapid_claims"]["sub"]})
        if "gone" in subscription_info["endpoint"]:
            raise push.WebPushException("gone", response=_Gone())

    monkeypatch.setattr(push, "webpush", fake)
    return calls


def test_R_PUSH_01_reminder_for_yesterday_then_done_for_the_day(client, app, sent):
    ids = seed(client)
    wid, sid = past_week_with(client, ids["Pâtes test"])  # Saturday 19-12 dinner
    client.post("/api/push/subscriptions", json=SUB, headers={"origin": "https://itadaki.example.test"})
    client.post("/api/push/subscriptions", json={**SUB, "endpoint": "https://push.example.test/gone"})
    sessions = app.state.db.sessions
    sunday_9 = datetime(2026, 12, 20, 8, 0, tzinfo=UTC)  # 09:00 in Paris, the day after the meal
    with sessions.begin() as s:
        labels = unrated_labels_of_day(s, push.yesterday(sunday_9))
        assert labels == ["Pâtes test"]
        assert push.run_reminder(s, sunday_9, "09:00", "fr", labels)
    assert [c["to"] for c in sent] == ["https://push.example.test/abc", "https://push.example.test/gone"]
    assert sent[0]["sub"] == "https://itadaki.example.test"
    assert "Pâtes test" in sent[0]["data"] and "/noter" in sent[0]["data"]
    status = client.get("/api/push/status").json()
    assert status["devices"] == 1  # the gone device was removed
    assert status["reminder"]["last_done"] == "2026-12-20" and status["reminder"]["last_error"] == ""
    with sessions.begin() as s:
        assert not push.run_reminder(s, datetime(2026, 12, 20, 9, 0, tzinfo=UTC), "09:00", "fr", labels)


def test_R_PUSH_01_failure_is_shown_and_tried_again(client, app, monkeypatch):
    def broken(subscription_info, data, **kw):
        raise push.WebPushException("down", response=None)

    monkeypatch.setattr(push, "webpush", broken)
    client.post("/api/push/subscriptions", json=SUB)
    now = datetime(2026, 12, 20, 8, 0, tzinfo=UTC)
    with app.state.db.sessions.begin() as s:
        push.run_reminder(s, now, "09:00", "fr", ["Pâtes test"])
    st = client.get("/api/push/status").json()["reminder"]
    assert st["last_done"] is None and st["last_error"].startswith("push failed")
    assert client.get("/api/meta").json()["state"]["reminder"]["error"].startswith("push failed")
    with app.state.db.sessions.begin() as s:
        assert not push.run_reminder(s, datetime(2026, 12, 20, 8, 10, tzinfo=UTC), "09:00", "fr", ["X"])
        assert push.run_reminder(s, datetime(2026, 12, 20, 8, 15, tzinfo=UTC), "09:00", "fr", ["X"])


def test_R_PUSH_01_nothing_to_rate_counts_as_done(client, app, sent):
    client.post("/api/push/subscriptions", json=SUB)
    with app.state.db.sessions.begin() as s:
        push.run_reminder(s, datetime(2026, 12, 20, 8, 0, tzinfo=UTC), "09:00", "fr", [])
    assert sent == []
    assert client.get("/api/push/status").json()["reminder"]["last_done"] == "2026-12-20"
