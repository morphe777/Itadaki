"""Recipe import from a web page (R-IMPORT-02).

The server downloads the page, only from public addresses (same guard as R-PHOTO-02), and keeps what the AI needs:
the schema.org Recipe of the page when it has one (most recipe sites do), else its visible text. The AI then writes
the recipe in the normalized format.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urljoin

import httpx
from fastapi import HTTPException

from itadaki import photos

MAX_PAGE = 3 * 1024 * 1024
MAX_TEXT = 30_000  # characters of visible text sent to the AI when the page has no schema.org Recipe


@dataclass
class Page:
    url: str
    title: str
    recipe: dict[str, Any] | None  # schema.org Recipe, as found in the page
    text: str
    image: str  # absolute address of the recipe picture, "" when none


_SKIP = frozenset({"script", "style", "noscript", "svg", "nav", "footer", "header", "form", "iframe"})


class _Reader(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.json_ld: list[str] = []
        self.text: list[str] = []
        self.title = ""
        self.og_image = ""
        self._skip = 0
        self._in_json_ld = False
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = dict(attrs)
        if tag == "script" and (a.get("type") or "").lower() == "application/ld+json":
            self._in_json_ld = True
            self.json_ld.append("")
        if tag == "meta" and (a.get("property") or a.get("name") or "").lower() == "og:image" and a.get("content"):
            self.og_image = self.og_image or str(a["content"])
        if tag == "title":
            self._in_title = True
        if tag in _SKIP:
            self._skip += 1

    def handle_endtag(self, tag: str) -> None:
        if tag == "script":
            self._in_json_ld = False
        if tag == "title":
            self._in_title = False
        if tag in _SKIP and self._skip:
            self._skip -= 1

    def handle_data(self, data: str) -> None:
        if self._in_json_ld:
            self.json_ld[-1] += data
        elif self._in_title:
            self.title += data
        elif not self._skip and data.strip():
            self.text.append(data.strip())


def _is_recipe(node: dict[str, Any]) -> bool:
    kind = node.get("@type")
    kinds = kind if isinstance(kind, list) else [kind]
    return "Recipe" in [str(k) for k in kinds]


def _find_recipe(data: Any) -> dict[str, Any] | None:
    """The first schema.org Recipe in a JSON-LD block (alone, in a list or in an @graph)."""
    if isinstance(data, list):
        for item in data:
            found = _find_recipe(item)
            if found:
                return found
    if isinstance(data, dict):
        if _is_recipe(data):
            return data
        return _find_recipe(data.get("@graph"))
    return None


def recipe_image(recipe: dict[str, Any] | None) -> str:
    """The picture the page gives for the recipe itself, as written there."""
    image = recipe.get("image") if recipe else None
    if isinstance(image, list):
        image = image[0] if image else None
    if isinstance(image, dict):
        image = image.get("url")
    return image if isinstance(image, str) else ""


def read(url: str, html: str) -> Page:
    """What the AI needs from the page at url."""
    reader = _Reader()
    reader.feed(html)
    recipe = None
    for block in reader.json_ld:
        try:
            recipe = _find_recipe(json.loads(block))
        except ValueError:
            continue  # a broken JSON-LD block of the page: the next block or the text is used
        if recipe:
            break
    image = recipe_image(recipe) or reader.og_image
    text = re.sub(r"\s+", " ", " ".join(reader.text))[:MAX_TEXT]
    return Page(url, " ".join(reader.title.split()), recipe, text, urljoin(url, image) if image else "")


def json_blocks(html: str) -> list[str]:
    """The JSON-LD blocks of a page, as text."""
    reader = _Reader()
    reader.feed(html)
    return reader.json_ld


def download(url: str) -> tuple[str, str]:
    """The HTML of the page at url (redirects checked one by one), with its final address."""
    headers = {"User-Agent": "Mozilla/5.0 Itadaki"}
    transport = photos.PublicOnly("page")
    with httpx.Client(transport=transport, timeout=20, follow_redirects=False, headers=headers) as client:
        for _ in range(photos.MAX_REDIRECTS + 1):
            photos.check_url(url, what="page")
            with client.stream("GET", url) as r:
                if r.is_redirect and "location" in r.headers:
                    url = urljoin(url, r.headers["location"])
                    continue
                if r.status_code != 200:
                    raise HTTPException(502, f"page not available (HTTP {r.status_code})")
                if "html" not in r.headers.get("content-type", "text/html"):
                    raise HTTPException(415, "this address is not a web page")
                data = b""
                for chunk in r.iter_bytes():
                    data += chunk
                    if len(data) > MAX_PAGE:
                        raise HTTPException(413, "page too large (3 MB at most)")
                return data.decode(r.encoding or "utf-8", errors="replace"), url
    raise HTTPException(502, "too many redirects")
