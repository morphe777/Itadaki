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


def seed(client: TestClient) -> dict[str, int]:
    """Small invented dataset."""
    ids = {}
    for name, ingredients, status in [
        ("Hachis test", [("Pomme de terre", 1, "kg"), ("Boeuf haché", 500, "g"), ("Lait", 20, "cl")], "validated"),
        ("Curry test", [("Poulet", 600, "g"), ("Lait de coco", 400, "ml")], "validated"),
        ("Gratin raté", [("Courgette", 3, "pièce")], "failed"),
        ("Pâtes test", [("Pâtes", 500, "g"), ("Lait", 50, "cl")], "to_test"),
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
