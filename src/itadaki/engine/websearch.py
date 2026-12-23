"""Internet search for the discovery engine: Tavily, Brave, SearXNG (Claude's own web search runs inside the LLM
call). R-SEARCH-01: the enabled providers are queried, all at once or one at a time (R-SEARCH-04)."""

from __future__ import annotations

import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from itertools import chain, count, zip_longest
from typing import Protocol

import httpx

from itadaki.tls import trusted

log = logging.getLogger("itadaki.websearch")


@dataclass(frozen=True)
class WebResult:
    title: str
    url: str
    snippet: str


@dataclass(frozen=True)
class ImageResult:
    """A picture found on the internet (R-PHOTO-03): a small preview, and the picture itself."""

    thumbnail: str
    url: str


class _HasUrl(Protocol):
    @property
    def url(self) -> str: ...


def tavily(api_key: str, query: str, max_results: int = 5) -> list[WebResult]:
    """POST https://api.tavily.com/search (docs.tavily.com, API reference > Search)."""
    r = httpx.post(
        "https://api.tavily.com/search",
        headers={"Authorization": f"Bearer {api_key}"},
        json={"query": query, "search_depth": "basic", "max_results": max_results},
        timeout=30,
    )
    r.raise_for_status()
    return [WebResult(x.get("title", ""), x.get("url", ""), x.get("content", "")) for x in r.json().get("results", [])]


def searxng(base_url: str, query: str, max_results: int = 5) -> list[WebResult]:
    """GET <instance>/search?q=…&format=json (docs.searxng.org, Search API). JSON must be enabled on the instance."""
    r = httpx.get(f"{base_url.rstrip('/')}/search", params={"q": query, "format": "json"}, timeout=30, verify=trusted())
    r.raise_for_status()
    results = r.json().get("results", [])[:max_results]
    return [WebResult(x.get("title", ""), x.get("url", ""), x.get("content", "")) for x in results]


def brave(api_key: str, query: str, max_results: int = 5) -> list[WebResult]:
    """GET https://api.search.brave.com/res/v1/web/search, header X-Subscription-Token (Brave Search API, Web
    search > Get started). Results in web.results[]: title, url, description."""
    r = httpx.get(
        "https://api.search.brave.com/res/v1/web/search",
        headers={"X-Subscription-Token": api_key, "Accept": "application/json"},
        params={"q": query, "count": max_results},
        timeout=30,
    )
    r.raise_for_status()
    results = r.json().get("web", {}).get("results", [])[:max_results]
    return [WebResult(x.get("title", ""), x.get("url", ""), x.get("description", "")) for x in results]


def tavily_images(api_key: str, query: str, max_results: int = 8) -> list[ImageResult]:
    """POST https://api.tavily.com/search with include_images: top-level images[] of {url, description}
    (docs.tavily.com, API reference > Search). No preview: the picture is its own preview."""
    r = httpx.post(
        "https://api.tavily.com/search",
        headers={"Authorization": f"Bearer {api_key}"},
        json={"query": query, "search_depth": "basic", "max_results": 5, "include_images": True},
        timeout=30,
    )
    r.raise_for_status()
    images = r.json().get("images", [])[:max_results]
    urls = [x if isinstance(x, str) else x.get("url", "") for x in images]
    return [ImageResult(u, u) for u in urls if u]


def brave_images(api_key: str, query: str, max_results: int = 8) -> list[ImageResult]:
    """GET https://api.search.brave.com/res/v1/images/search (Brave Search API, Image search > Get started):
    results[].thumbnail.src (preview through Brave), results[].properties.url (the picture). Must be in the plan
    of the key."""
    r = httpx.get(
        "https://api.search.brave.com/res/v1/images/search",
        headers={"X-Subscription-Token": api_key, "Accept": "application/json"},
        params={"q": query, "count": max_results, "safesearch": "strict"},
        timeout=30,
    )
    r.raise_for_status()
    out = []
    for x in r.json().get("results", [])[:max_results]:
        url = (x.get("properties") or {}).get("url", "")
        thumb = (x.get("thumbnail") or {}).get("src", "") or url
        if url:
            out.append(ImageResult(thumb, url))
    return out


def searxng_images(base_url: str, query: str, max_results: int = 8) -> list[ImageResult]:
    """GET <instance>/search?q=…&categories=images&format=json. Fields img_src and thumbnail_src: the names of the
    image result type (docs.searxng.org, Result types > Image); the JSON output is not documented."""
    r = httpx.get(
        f"{base_url.rstrip('/')}/search",
        params={"q": query, "format": "json", "categories": "images"},
        timeout=30,
        verify=trusted(),
    )
    r.raise_for_status()
    out = []
    for x in r.json().get("results", []):
        url = x.get("img_src", "")
        if url.startswith(("http://", "https://")):
            thumb = x.get("thumbnail_src", "") or url
            out.append(ImageResult(thumb if thumb.startswith(("http://", "https://")) else url, url))
    return out[:max_results]


def _ask[R: _HasUrl](one: Callable[[str], list[R]], query: str) -> list[R] | None:
    """One provider; None when it fails (a provider down must not stop the others)."""
    try:
        return one(query)
    except Exception as exc:
        log.warning("web_search_provider_failed", extra={"query": query, "error": str(exc)})
        return None


def combined[R: _HasUrl](searches: list[Callable[[str], list[R]]]) -> Callable[[str], list[R]]:
    """Query every provider; one that fails is skipped (logged), the others still answer. R-SEARCH-03: results
    alternate, the first of each provider, then the second…: the callers read only the first ones."""

    def search(query: str) -> list[R]:
        seen: set[str] = set()
        out: list[R] = []
        # R-ENG-01: every provider at the same time.
        with ThreadPoolExecutor(max_workers=len(searches)) as pool:
            answers = list(pool.map(lambda one: _ask(one, query), searches))
        failures = sum(1 for a in answers if a is None)
        for r in chain.from_iterable(zip_longest(*(a or [] for a in answers))):
            if r is not None and r.url not in seen:
                seen.add(r.url)
                out.append(r)
        if failures == len(searches):
            raise RuntimeError("every search provider failed")
        return out

    return search


_turns = count()  # one for the whole process: the turn goes on from one run to the next


def one_at_a_time[R: _HasUrl](searches: list[Callable[[str], list[R]]], rotate: bool) -> Callable[[str], list[R]]:
    """R-SEARCH-04: one provider per search, each in turn (rotate) or always the first. The next one answers when it
    fails or finds nothing."""

    def search(query: str) -> list[R]:
        start = next(_turns) % len(searches) if rotate else 0
        failures = 0
        for one in searches[start:] + searches[:start]:
            answer = _ask(one, query)
            if answer:
                return answer
            failures += answer is None
        if failures == len(searches):
            raise RuntimeError("every search provider failed")
        return []

    return search


def by_mode[R: _HasUrl](mode: str, searches: list[Callable[[str], list[R]]]) -> Callable[[str], list[R]]:
    return combined(searches) if mode == "all" else one_at_a_time(searches, rotate=mode == "rotate")
