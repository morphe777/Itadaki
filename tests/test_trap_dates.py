"""Trap dates: the whole flow (week, engine, shopping) with the clock on a year end, a month end late in the
evening and a daylight saving change. Days are Paris days, never UTC days."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from itadaki.app import create_app
from itadaki.config import Settings
from itadaki.engine.fake import FakeLLM

from .conftest import PASSWORD, seed
from .test_api import run_engine

TRAPS = [
    # (UTC clock, expected start of the week to plan; weeks start on Tuesday)
    (datetime(2026, 12, 31, 22, 30, tzinfo=UTC), "2027-01-05"),  # Thursday 31-12 23:30 in Paris
    (datetime(2026, 12, 29, 23, 30, tzinfo=UTC), "2027-01-05"),  # Wednesday 30-12 00:30 in Paris, UTC still Tuesday
    (datetime(2027, 1, 31, 22, 59, tzinfo=UTC), "2027-02-02"),  # Sunday 31-01 23:59 in Paris
    (datetime(2027, 3, 29, 22, 30, tzinfo=UTC), "2027-03-30"),  # Tuesday 30-03 00:30 in Paris, after the DST change
]


@pytest.mark.parametrize(("now", "start"), TRAPS)
def test_full_flow_on_trap_dates(tmp_path: Path, now: datetime, start: str):
    llm = FakeLLM()
    settings = Settings(data_dir=tmp_path / "data", secure_cookies=False, commit="abc1234")
    app = create_app(settings, clock=lambda: now, llm_factory=lambda cfg, secrets: llm)
    with TestClient(app) as c:
        assert c.post("/api/auth/setup", json={"code": app.state.setup_code.value, "password": PASSWORD}).is_success
        seed(c)
        assert c.get("/api/weeks/current").json()["start_date"] == start
        week = c.post(f"/api/weeks/by-date/{start}").json()
        days = [s["day"] for s in week["slots"]]
        assert days[0] == start and len(week["slots"]) == 14 and len(set(days)) == 8
        week = run_engine(c, week["id"])
        assert week["last_run"]["status"] == "done"
        first = next(p for p in week["proposals"] if p["source"] == "known")
        c.patch(f"/api/weeks/{week['id']}/proposals/{first['id']}", json={"status": "kept"})
        c.patch(f"/api/weeks/{week['id']}/slots/{week['slots'][0]['id']}", json={"proposal_id": first["id"]})
        items = c.post(f"/api/weeks/{week['id']}/shopping").json()["items"]
        assert any(i["origin"] == "menu" for i in items)
