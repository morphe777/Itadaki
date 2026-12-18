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
    app = create_app(Settings(data_dir=tmp_path / "data", secure_cookies=False, web_dir=web))
    with TestClient(app) as c:
        for path in ("/", "/recettes"):
            r = c.get(path)
            assert r.status_code == 200 and r.headers["cache-control"] == "no-cache"
