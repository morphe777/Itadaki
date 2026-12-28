"""What protects the app: access, password, sessions, keys, size of what is sent, addresses read."""

import http.server
import socket
import threading
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from itadaki import photos, webpage
from itadaki.api.access import ACCESS
from tests.conftest import NOW, PASSWORD

NEW = "another long password"
COMPATIBLE = {"id": "local", "kind": "openai_compatible", "name": "L", "base_url": "https://ai.example.test/v1"}


def configure(client, **patch):
    r = client.put("/api/config", json={**client.get("/api/config").json(), **patch})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def other(app, client):
    """A second browser of the same app, logged in too."""
    browser = TestClient(app)
    assert browser.post("/api/auth/login", json={"password": PASSWORD}).status_code == 200
    return browser


def key_set(client, name="ai:local"):
    return client.get("/api/secrets").json()[name]["set"]


# ---------------------------------------------------------------- access


def test_every_route_but_the_public_ones_asks_for_a_login(anon):
    for (method, path), access in ACCESS.items():
        if access != "public":
            url = path.replace("{start}", "2026-12-22").replace("{name}", "x")
            url = "/".join("1" if part.startswith("{") else part for part in url.split("/"))
            assert anon.request(method, url).status_code == 401, (method, path)


@pytest.mark.parametrize("path", ["/api/units", "/api/openapi.json"])
def test_lists_and_description_of_the_api_need_a_login(client, path):
    assert client.get(path).status_code == 200
    client.post("/api/auth/logout")
    assert client.get(path).status_code == 401


# ---------------------------------------------------------------- R-SEC-01: the keys


def test_R_SEC_01_a_write_token_cannot_change_the_settings(client):
    token = client.post("/api/tokens", json={"name": "bot", "scope": "write"}).json()["token"]
    cfg = client.get("/api/config").json()
    client.post("/api/auth/logout")
    h = {"authorization": f"Bearer {token}"}
    assert client.get("/api/config", headers=h).status_code == 200
    assert client.put("/api/config", json=cfg, headers=h).status_code == 403


@pytest.mark.parametrize(
    "change", [{"base_url": "https://other.example.test/v1"}, {"kind": "openrouter"}], ids=["address", "kind"]
)
def test_R_SEC_01_a_key_never_follows_a_provider_to_another_address(client, change):
    configure(client, ai_providers=[COMPATIBLE])
    client.put("/api/secrets", json={"ai:local": "key-of-the-first-address"})
    configure(
        client, ai_providers=[{**COMPATIBLE, "name": "Renamed", "model": "m", "base_url": COMPATIBLE["base_url"] + "/"}]
    )
    assert key_set(client)
    configure(client, ai_providers=[{**COMPATIBLE, **change}])
    assert not key_set(client)


def test_R_SEC_01_a_search_key_does_not_go_to_another_service(client):
    configure(client, search_providers=[{"id": "web", "kind": "tavily", "name": "T"}])
    client.put("/api/secrets", json={"search:web": "key-of-tavily"})
    configure(client, search_providers=[{"id": "web", "kind": "brave", "name": "B"}])
    assert not key_set(client, "search:web")


def test_R_SEC_01_the_models_of_another_address_are_not_asked_with_the_stored_key(client, monkeypatch):
    asked = []
    monkeypatch.setattr("itadaki.engine.service.list_models", lambda provider, key: asked.append(key) or [])
    configure(client, ai_providers=[COMPATIBLE])
    client.put("/api/secrets", json={"ai:local": "stored"})
    other = {**COMPATIBLE, "base_url": "https://other.example.test/v1"}
    for body in ({"provider": COMPATIBLE}, {"provider": other}, {"provider": other, "key": "typed"}):
        client.post("/api/ai/models", json=body)
    assert asked == ["stored", "", "typed"]


# ---------------------------------------------------------------- R-AUTH-01, R-AUTH-02: password and sessions


def test_R_AUTH_01_five_wrong_passwords_then_a_minute_of_rest(client, app):
    client.post("/api/auth/logout")

    def attempt(password):
        return client.post("/api/auth/login", json={"password": password})

    assert [attempt("nope").status_code for _ in range(5)] == [401] * 5
    refused = attempt(PASSWORD)  # even the right one: nothing is said about it
    assert refused.status_code == 429 and refused.headers["retry-after"] == "60"
    app.state.clock = lambda: NOW + timedelta(seconds=61)
    assert attempt("nope").status_code == 401  # five new attempts
    assert attempt(PASSWORD).status_code == 200


def test_R_AUTH_01_a_right_password_forgets_the_wrong_ones(client):
    for _ in range(3):
        for _ in range(4):
            assert client.post("/api/auth/login", json={"password": "nope"}).status_code == 401
        assert client.post("/api/auth/login", json={"password": PASSWORD}).status_code == 200


def test_R_AUTH_02_a_new_password_closes_the_other_sessions(client, other):
    assert client.get("/api/auth/sessions").json() == {"others": 1}
    wrong = client.put("/api/auth/password", json={"current": "nope", "password": NEW})
    assert wrong.status_code == 403
    assert client.put("/api/auth/password", json={"current": PASSWORD, "password": "short"}).status_code == 422
    assert other.get("/api/config").status_code == 200
    assert client.put("/api/auth/password", json={"current": PASSWORD, "password": NEW}).json() == {"closed": 1}
    assert client.get("/api/config").status_code == 200  # this one stays
    assert other.get("/api/config").status_code == 401
    assert other.post("/api/auth/login", json={"password": PASSWORD}).status_code == 401
    assert other.post("/api/auth/login", json={"password": NEW}).status_code == 200


def test_R_AUTH_02_the_other_sessions_closed_without_a_new_password(client, other):
    assert client.delete("/api/auth/sessions").json() == {"closed": 1}
    assert client.get("/api/auth/sessions").json() == {"others": 0}
    assert other.get("/api/config").status_code == 401


def test_R_AUTH_02_the_current_password_is_guessed_no_faster_there(client):
    body = {"current": "nope", "password": NEW}
    assert [client.put("/api/auth/password", json=body).status_code for _ in range(6)] == [403] * 5 + [429]


def test_a_login_sweeps_the_sessions_that_are_over(client, app):
    from sqlalchemy import update

    from itadaki.models import UiSession

    with app.state.db.sessions.begin() as s:
        s.execute(update(UiSession).values(expires_at=NOW - timedelta(days=9999)))
    client.post("/api/auth/login", json={"password": PASSWORD})
    with app.state.db.sessions() as s:
        assert s.query(UiSession).count() == 1


# ---------------------------------------------------------------- R-HTTP-01: what is received, what is sent


@pytest.mark.parametrize("told", [True, False], ids=["size told", "size not told"])
def test_R_HTTP_01_too_much_data_is_refused_before_it_is_read(anon, told):
    def body():
        for _ in range(40):
            yield b"x" * 1024 * 1024

    headers = {"content-type": "image/jpeg"} | ({"content-length": str(40 * 1024 * 1024)} if told else {})
    r = anon.put("/api/recipes/1/photo", content=body(), headers=headers)
    assert r.status_code == 413


def test_R_HTTP_01_the_pages_say_what_a_browser_may_do(client):
    h = client.get("/api/health").headers
    assert h["x-content-type-options"] == "nosniff"
    assert h["referrer-policy"] == "same-origin"
    assert "frame-ancestors 'none'" in h["content-security-policy"]


# ---------------------------------------------------------------- R-PHOTO-02, R-IMPORT-02: the address checked is the one read


@pytest.fixture
def inside():
    """A server of this machine: it must never be reached."""
    asked = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            asked.append(self.headers["host"])
            self.send_response(200)
            self.send_header("content-type", "text/html")
            self.end_headers()
            self.wfile.write(b"<title>inside</title>")

        def log_message(self, *args):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_port, asked
    server.shutdown()
    server.server_close()


@pytest.mark.parametrize("download", [webpage.download, photos.download])
def test_R_PHOTO_02_a_name_that_changes_address_after_the_check_is_refused(monkeypatch, inside, download):
    port, asked = inside
    real, answers = socket.getaddrinfo, iter(["93.184.215.14"])

    def resolve(host, *args, **kwargs):
        if host in ("turning.example.test", b"turning.example.test"):
            host = next(answers, "127.0.0.1")
        return real(host, *args, **kwargs)

    monkeypatch.setattr(socket, "getaddrinfo", resolve)
    with pytest.raises(Exception, match="public internet address"):
        download(f"http://turning.example.test:{port}/")
    assert asked == []


def test_R_PHOTO_02_the_address_checked_is_read_under_its_own_name(monkeypatch, inside):
    port, asked = inside
    real = socket.getaddrinfo
    # The first address does not answer: the next one is tried.
    both = [(0, 0, 0, "", ("127.0.0.2", 0)), (0, 0, 0, "", ("127.0.0.1", 0))]
    monkeypatch.setattr(photos, "_is_public", lambda address: True)
    monkeypatch.setattr(
        socket, "getaddrinfo", lambda host, *a, **k: both if host == "site.example.test" else real(host, *a, **k)
    )
    html, url = webpage.download(f"http://site.example.test:{port}/")
    assert "inside" in html and url == f"http://site.example.test:{port}/"
    assert asked == [f"site.example.test:{port}"]


# ---------------------------------------------------------------- R-WEEK-01


def test_a_new_week_opened_twice_at_once_is_one_week(client):
    for n in range(8):
        start, seen = f"2027-0{n + 1}-15", []
        gate = threading.Barrier(2)

        def go(start=start, seen=seen, gate=gate):
            gate.wait()
            seen.append(client.post(f"/api/weeks/by-date/{start}"))

        both = [threading.Thread(target=go) for _ in range(2)]
        for t in both:
            t.start()
        for t in both:
            t.join()
        assert [r.status_code for r in seen] == [200, 200]
        assert seen[0].json()["id"] == seen[1].json()["id"]
