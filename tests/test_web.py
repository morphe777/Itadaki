"""The built front-end served by the back end."""

from __future__ import annotations

import io
import zipfile

from fastapi.testclient import TestClient

from itadaki.app import create_app
from itadaki.config import Settings
from tests.conftest import PASSWORD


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


def test_R_EXT_01_the_extension_is_downloaded_in_one_folder(tmp_path):
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<html></html>")
    app = create_app(Settings(data_dir=tmp_path / "data", secure_cookies=False, web_dir=web, scheduler=False))
    with TestClient(app) as c:
        assert c.get("/api/extension.zip").status_code == 401
        c.post("/api/auth/setup", json={"code": app.state.setup_code.value, "password": PASSWORD})
        assert c.get("/api/extension.zip").status_code == 404  # a front built without it
        (web / "extension/icons").mkdir(parents=True)
        for name in ("manifest.json", "icons/16.png", "files.json"):
            (web / "extension" / name).write_text(name)
        r = c.get("/api/extension.zip")
        assert "itadaki-extension.zip" in r.headers["content-disposition"]
        names = zipfile.ZipFile(io.BytesIO(r.content)).namelist()
        assert names == ["itadaki-extension/icons/16.png", "itadaki-extension/manifest.json"]
