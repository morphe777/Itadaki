"""The built front-end served by the back end."""

from __future__ import annotations

from fastapi.testclient import TestClient

from itadaki.app import create_app
from itadaki.config import Settings


def test_the_page_is_never_kept_stale_by_the_browser(tmp_path):
    """Bug: after an update, the browser kept the old index.html and so the old interface."""
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<!doctype html><title>x</title>")
    (web / "assets" / "index-abc.js").write_text("1")
    app = create_app(Settings(data_dir=tmp_path / "data", secure_cookies=False, web_dir=web, scheduler=False))
    with TestClient(app) as c:
        for path in ("/", "/recettes"):
            r = c.get(path)
            assert r.status_code == 200 and r.headers["cache-control"] == "no-cache"


def test_R_PUSH_01_service_worker_and_manifest_are_served_at_the_root(tmp_path):
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<!doctype html><title>x</title>")
    (web / "sw.js").write_text("self.addEventListener('push', () => {});")
    (web / "manifest.webmanifest").write_text("{}")
    app = create_app(Settings(data_dir=tmp_path / "data", secure_cookies=False, web_dir=web, scheduler=False))
    with TestClient(app) as c:
        sw = c.get("/sw.js")
        assert sw.headers["content-type"].startswith("text/javascript") and sw.headers["cache-control"] == "no-cache"
        assert c.get("/manifest.webmanifest").headers["content-type"].startswith("application/manifest+json")
