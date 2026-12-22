"""R-IMPORT-02: a recipe imported from a web page."""

from __future__ import annotations

import json
import socket

import pytest

from itadaki import webpage

RECIPE_LD = {
    "@context": "https://schema.org",
    "@graph": [
        {"@type": "WebPage", "name": "Blog"},
        {
            "@type": ["Recipe"],
            "name": "Curry de lentilles",
            "recipeYield": "4",
            "recipeIngredient": ["200 g de lentilles corail", "1 oignon émincé"],
            "recipeInstructions": [{"@type": "HowToStep", "text": "Faire revenir l'oignon."}],
            "image": [{"url": "/img/curry.jpg"}],
        },
    ],
}
PAGE = (
    "<html><head><title>Curry de lentilles - Le blog</title>"
    '<script type="application/ld+json">{broken</script>'
    f'<script type="application/ld+json">{json.dumps(RECIPE_LD)}</script>'
    "</head><body><nav>Menu</nav><p>Ma grand-mère faisait ce curry.</p><script>var x=1;</script></body></html>"
)


def test_R_IMPORT_02_schema_org_recipe_is_found_in_a_graph():
    page = webpage.read("https://recettes.example.test/curry", PAGE)
    assert page.recipe is not None and page.recipe["name"] == "Curry de lentilles"
    assert page.image == "https://recettes.example.test/img/curry.jpg"
    assert page.title == "Curry de lentilles - Le blog"
    assert "grand-mère" in page.text and "Menu" not in page.text and "var x" not in page.text


def test_R_IMPORT_02_page_without_schema_org_gives_its_text_and_og_image():
    html = (
        '<html><head><meta property="og:image" content="https://cdn.example.test/p.jpg"></head>'
        "<body><h1>Tarte</h1><p>Mélanger.</p></body></html>"
    )
    page = webpage.read("https://recettes.example.test/tarte", html)
    assert page.recipe is None and page.text == "Tarte Mélanger." and page.image == "https://cdn.example.test/p.jpg"


class _Answer:
    def __init__(self, body: str, status: int = 200, headers: dict[str, str] | None = None) -> None:
        self.status_code = status
        self.headers = headers or {"content-type": "text/html; charset=utf-8"}
        self.is_redirect = "location" in self.headers
        self.encoding = "utf-8"
        self._body = body.encode()

    def iter_bytes(self):
        yield self._body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.fixture
def public_web(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: [(0, 0, 0, "", ("93.184.215.14", 0))])
    monkeypatch.setattr("httpx.Client.stream", lambda self, method, url: _Answer(PAGE))


def test_R_IMPORT_02_recipe_enters_to_test_with_its_address_and_picture(client, public_web):
    url = "https://recettes.example.test/curry"
    r = client.post("/api/recipes/import", json={"url": url})
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["name"] == "Curry de lentilles"
    assert (data["status"], data["origin"], data["source_url"]) == ("discovery", "import", url)
    assert data["image_url"] == "https://recettes.example.test/img/curry.jpg"
    assert client.post("/api/recipes/import", json={"url": url}).status_code == 409


def test_R_IMPORT_02_never_reads_this_machine_or_the_local_network(client, monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: [(0, 0, 0, "", ("192.168.77.77", 0))])
    r = client.post("/api/recipes/import", json={"url": "https://nas.example.test/recette"})
    assert r.status_code == 422 and r.json()["detail"] == "page address must be a public internet address"


def test_R_IMPORT_02_page_without_recipe_is_refused(client, monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: [(0, 0, 0, "", ("93.184.215.14", 0))])
    monkeypatch.setattr("httpx.Client.stream", lambda self, method, url: _Answer("<html><body>404</body></html>"))
    r = client.post("/api/recipes/import", json={"url": "https://recettes.example.test/vide"})
    assert r.status_code == 422 and r.json()["detail"] == "no recipe found on this page"


def test_R_IMPORT_02_needs_write_access(client):
    read = client.post("/api/tokens", json={"name": "agent", "scope": "read"}).json()["token"]
    client.post("/api/auth/logout")
    r = client.post(
        "/api/recipes/import",
        json={"url": "https://recettes.example.test/x"},
        headers={"authorization": f"Bearer {read}"},
    )
    assert r.status_code == 403
