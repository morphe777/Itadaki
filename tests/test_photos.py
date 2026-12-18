"""Recipe photos: R-PHOTO-01 (stored file), R-PHOTO-02 (download from the internet), R-PHOTO-03 (picture search)."""

from __future__ import annotations

import socket

import pytest

from itadaki import photos
from itadaki.engine import websearch
from tests.conftest import seed
from tests.test_api import configure, open_week

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 200
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 200


def put_photo(client, recipe_id, data, media="image/jpeg"):
    return client.put(f"/api/recipes/{recipe_id}/photo", content=data, headers={"content-type": media})


def files(app):
    folder = app.state.settings.data_dir / "photos"
    return sorted(p.name for p in folder.iterdir()) if folder.exists() else []


def test_R_PHOTO_01_photo_is_stored_shown_replaced_and_removed(client, app):
    rid = seed(client)["Curry test"]
    r = put_photo(client, rid, JPEG)
    assert r.status_code == 200, r.text
    url = r.json()["photo_url"]
    assert url.startswith("/api/photos/") and url.endswith(".jpg")
    got = client.get(url)
    assert got.content == JPEG and got.headers["content-type"] == "image/jpeg"
    assert "immutable" in got.headers["cache-control"]
    assert client.get(f"/api/recipes/{rid}").json()["photo_url"] == url
    # A new photo gets a new name; the old file goes away.
    url2 = put_photo(client, rid, PNG, "image/png").json()["photo_url"]
    assert url2 != url and url2.endswith(".png")
    assert client.get(url).status_code == 404
    assert len(files(app)) == 1
    # Removing the photo removes the file.
    assert client.delete(f"/api/recipes/{rid}/photo").json()["photo_url"] == ""
    assert files(app) == []


def test_R_PHOTO_01_deleting_a_recipe_deletes_its_photo(client, app):
    rid = seed(client)["Curry test"]
    put_photo(client, rid, JPEG)
    assert len(files(app)) == 1
    client.delete(f"/api/recipes/{rid}")
    assert files(app) == []


def test_R_PHOTO_01_only_small_images_are_taken(client, app):
    rid = seed(client)["Curry test"]
    assert put_photo(client, rid, b"<html>not a picture</html>").status_code == 415
    assert put_photo(client, rid, b"GIF89a" + b"\x00" * 50, "image/gif").status_code == 415
    assert put_photo(client, rid, b"\xff\xd8\xff" + b"\x00" * photos.MAX_UPLOAD).status_code == 413
    assert files(app) == []
    # A name that is not a photo name is never read from the disk.
    assert client.get("/api/photos/..%2Fitadaki.db").status_code == 404
    assert client.get("/api/photos/secrets.txt").status_code == 404


def test_R_PHOTO_01_placed_dish_shows_its_photo(client):
    rid = seed(client)["Curry test"]
    url = put_photo(client, rid, JPEG).json()["photo_url"]
    week = open_week(client)
    p = client.post(f"/api/weeks/{week['id']}/proposals", json={"recipe_id": rid}).json()
    proposal = next(x for x in p["proposals"] if x["recipe_id"] == rid)
    slot = next(s for s in week["slots"] if s["covered"] and not s["fixed"])
    w = client.patch(f"/api/weeks/{week['id']}/slots/{slot['id']}", json={"proposal_id": proposal["id"]}).json()
    assert next(s for s in w["slots"] if s["id"] == slot["id"])["photo_url"] == url
    assert all(s["photo_url"] == "" for s in w["slots"] if s["id"] != slot["id"])


def test_R_PHOTO_01_photo_needs_the_right_access(client):
    rid = seed(client)["Curry test"]
    url = put_photo(client, rid, JPEG).json()["photo_url"]
    read = client.post("/api/tokens", json={"name": "r", "scope": "read"}).json()["token"]
    client.post("/api/auth/logout")
    assert client.get(url).status_code == 401
    h = {"Authorization": f"Bearer {read}"}
    assert client.get(url, headers=h).status_code == 200
    assert client.put(f"/api/recipes/{rid}/photo", content=JPEG, headers=h).status_code == 403
    # Searching and downloading pictures: the browser only.
    assert client.get("/api/photo-proxy", params={"url": "https://example.test/a.jpg"}, headers=h).status_code == 403
    assert client.get("/api/photo-search", params={"q": "Curry"}, headers=h).status_code == 403


@pytest.mark.parametrize(
    "address",
    ["127.0.0.1", "10.1.2.3", "192.168.77.77", "172.16.0.5", "169.254.169.254", "::1", "fd00::1", "0.0.0.0"],
)
def test_R_PHOTO_02_never_downloads_from_this_machine_or_the_local_network(client, monkeypatch, address):
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: [(0, 0, 0, "", (address, 0))])
    r = client.get("/api/photo-proxy", params={"url": "https://pictures.example.test/dish.jpg"})
    assert r.status_code == 422
    assert "public" in r.json()["detail"]


def test_R_PHOTO_02_only_web_addresses(client):
    for url in ("file:///etc/passwd", "ftp://example.test/a.jpg", "not a url"):
        assert client.get("/api/photo-proxy", params={"url": url}).status_code == 422


def test_R_PHOTO_02_a_redirect_to_the_local_network_is_refused(client, monkeypatch):
    def resolve(host, port):
        return [(0, 0, 0, "", ("93.184.215.14" if host == "pictures.example.test" else "10.0.0.8", 0))]

    class Answer:
        def __init__(self, status, headers, body=b""):
            self.status_code, self.headers, self.body = status, headers, body
            self.is_redirect = status in (301, 302, 303, 307, 308)

        def iter_bytes(self):
            yield self.body

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    asked = []

    def stream(self, method, url):
        asked.append(url)
        return Answer(302, {"location": "http://intranet.example.test/secret.jpg"})

    monkeypatch.setattr(socket, "getaddrinfo", resolve)
    monkeypatch.setattr("httpx.Client.stream", stream)
    r = client.get("/api/photo-proxy", params={"url": "https://pictures.example.test/dish.jpg"})
    assert r.status_code == 422
    assert asked == ["https://pictures.example.test/dish.jpg"]  # the local address was never asked


def test_R_PHOTO_02_downloads_a_public_picture(client, monkeypatch):
    class Answer:
        status_code, headers, is_redirect = 200, {}, False

        def iter_bytes(self):
            yield JPEG

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: [(0, 0, 0, "", ("93.184.215.14", 0))])
    monkeypatch.setattr("httpx.Client.stream", lambda self, method, url: Answer())
    r = client.get("/api/photo-proxy", params={"url": "https://pictures.example.test/dish.jpg"})
    assert r.status_code == 200 and r.content == JPEG and r.headers["content-type"] == "image/jpeg"


def test_R_PHOTO_03_every_provider_is_asked_for_pictures(client, monkeypatch):
    assert client.get("/api/photo-search", params={"q": "Curry test"}).status_code == 409  # no search provider yet
    configure(
        client,
        search_providers=[
            {"id": "tavily", "kind": "tavily", "name": "Tavily"},
            {"id": "searxng", "kind": "searxng", "name": "SearXNG", "url": "https://search.example.test"},
        ],
    )
    client.put("/api/secrets", json={"search:tavily": "tvly-invented"})
    asked = []

    def tavily(key, query, max_results=8):
        asked.append(("tavily", key, query))
        return [websearch.ImageResult("https://a.example.test/1.jpg", "https://a.example.test/1.jpg")]

    def searxng(url, query, max_results=8):
        asked.append(("searxng", url, query))
        return [
            websearch.ImageResult("https://b.example.test/t.jpg", "https://b.example.test/2.jpg"),
            websearch.ImageResult("https://a.example.test/1.jpg", "https://a.example.test/1.jpg"),
        ]

    monkeypatch.setattr(websearch, "tavily_images", tavily)
    monkeypatch.setattr(websearch, "searxng_images", searxng)
    r = client.get("/api/photo-search", params={"q": "Curry test"})
    assert r.status_code == 200, r.text
    assert sorted(asked) == [
        ("searxng", "https://search.example.test", "Curry test recette"),
        ("tavily", "tvly-invented", "Curry test recette"),
    ]
    assert r.json() == [
        {"thumbnail": "https://a.example.test/1.jpg", "url": "https://a.example.test/1.jpg"},
        {"thumbnail": "https://b.example.test/t.jpg", "url": "https://b.example.test/2.jpg"},
    ]


def test_R_PHOTO_03_provider_answers_are_read(monkeypatch):
    class Answer:
        def __init__(self, data):
            self.data = data

        def raise_for_status(self):
            return None

        def json(self):
            return self.data

    monkeypatch.setattr(
        "httpx.get",
        lambda url, **kw: Answer(
            {
                "results": [
                    {
                        "thumbnail": {"src": "https://t.example.test/x"},
                        "properties": {"url": "https://i.example.test/x.jpg"},
                    }
                ]
            }
            if "brave" in url
            else {
                "results": [
                    {"img_src": "https://i.example.test/y.jpg", "thumbnail_src": "https://t.example.test/y"},
                    {"img_src": "data:image/png;base64,AAA"},
                ]
            }
        ),
    )
    monkeypatch.setattr(
        "httpx.post",
        lambda url, **kw: Answer({"images": [{"url": "https://i.example.test/z.jpg"}, "https://i.example.test/w.jpg"]}),
    )
    assert websearch.brave_images("k", "q") == [
        websearch.ImageResult("https://t.example.test/x", "https://i.example.test/x.jpg")
    ]
    assert websearch.searxng_images("https://s.example.test", "q") == [
        websearch.ImageResult("https://t.example.test/y", "https://i.example.test/y.jpg")
    ]
    assert [i.url for i in websearch.tavily_images("k", "q")] == [
        "https://i.example.test/z.jpg",
        "https://i.example.test/w.jpg",
    ]
