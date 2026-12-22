from __future__ import annotations

import time
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from itadaki.app import create_app
from itadaki.config import Settings
from itadaki.engine.fake import FakeLLM, FakeWeb

# Fixed clock: Monday 21-12-2026, 10:00 in Paris (planning day). Never the real day.
NOW = datetime(2026, 12, 21, 9, 0, tzinfo=UTC)
PASSWORD = "correct horse battery"


class Box:
    llm = FakeLLM()
    web = FakeWeb()


@pytest.fixture
def box() -> Box:
    b = Box()
    b.llm = FakeLLM()
    b.web = FakeWeb()
    return b


@pytest.fixture
def app(tmp_path: Path, box: Box):
    settings = Settings(data_dir=tmp_path / "data", secure_cookies=False, commit="abc1234", scheduler=False)
    return create_app(
        settings,
        clock=lambda: NOW,
        llm_factory=lambda cfg, secrets: box.llm,
        web_factory=lambda cfg, secrets, llm: box.web,
    )


@pytest.fixture
def anon(app):
    with TestClient(app) as c:
        yield c


@pytest.fixture
def client(app):
    """Logged-in browser session (password created through the first-launch flow)."""
    with TestClient(app) as c:
        code = app.state.setup_code.value
        r = c.post("/api/auth/setup", json={"code": code, "password": PASSWORD})
        assert r.status_code == 200, r.text
        yield c


def stock(client: TestClient, count: int = 2) -> dict:
    """Run the discovery engine by hand and wait for it: its state, with the recipes in stock."""
    r = client.post("/api/discoveries/run", json={"count": count})
    assert r.status_code == 200, r.text
    for _ in range(300):
        state = client.get("/api/discoveries").json()
        if state["run"] and state["run"]["status"] != "running":
            return state
        time.sleep(0.02)
    raise AssertionError("discovery still running")


def make_known_plate(client: TestClient, component_ids: list[int], rating: str = "again") -> dict | None:
    """R-PLATE-04: a plate eaten on Saturday 19-12-2026 (the clock is on the 21st) and rated."""
    w = client.post("/api/weeks/by-date/2026-12-15").json()
    w = client.post(f"/api/weeks/{w['id']}/proposals", json={"component_ids": component_ids}).json()
    slot = next(s for s in w["slots"] if s["day"] == "2026-12-19" and s["meal"] == "dinner")
    client.patch(f"/api/weeks/{w['id']}/slots/{slot['id']}", json={"covered": True})
    client.patch(f"/api/weeks/{w['id']}/slots/{slot['id']}", json={"proposal_id": w["proposals"][-1]["id"]})
    r = client.put(f"/api/weeks/{w['id']}/slots/{slot['id']}/rating", json={"rating": rating})
    assert r.status_code == 200, r.text
    plates = client.get("/api/plates").json()
    return next((p for p in plates if sorted(p["component_ids"]) == sorted(component_ids)), None)


def seed(client: TestClient) -> dict[str, int]:
    """Small invented dataset."""
    ids = {}
    for name, ingredients, status in [
        ("Hachis test", [("Pomme de terre", 1, "kg"), ("Boeuf haché", 500, "g"), ("Lait", 20, "cl")], "again"),
        ("Curry test", [("Poulet", 600, "g"), ("Lait de coco", 400, "ml")], "again"),
        ("Gratin raté", [("Courgette", 3, "pièce")], "failed"),
        ("Pâtes test", [("Pâtes", 500, "g"), ("Lait", 50, "cl")], "discovery"),
    ]:
        r = client.post(
            "/api/recipes",
            json={
                "name": name,
                "base_servings": 4,
                "status": status,
                "ingredients": [{"name": n, "quantity": q, "unit": u} for n, q, u in ingredients],
                "steps": ["Cuire."],
            },
        )
        ids[name] = r.json()["id"]
    return ids
