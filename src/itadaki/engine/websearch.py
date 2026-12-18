"""Internet search for new recipe ideas: Tavily, Brave, SearXNG (Claude's own web search runs inside the LLM
call). R-SEARCH-01: every enabled provider is queried; results are merged, one per URL."""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass

import httpx

log = logging.getLogger("itadaki.websearch")


@dataclass(frozen=True)
class WebResult:
    title: str
    url: str
    snippet: str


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
    r = httpx.get(f"{base_url.rstrip('/')}/search", params={"q": query, "format": "json"}, timeout=30)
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


def combined(searches: list[Callable[[str], list[WebResult]]]) -> Callable[[str], list[WebResult]]:
    """Query every provider; one that fails is skipped (logged), the others still answer."""

    def search(query: str) -> list[WebResult]:
        seen: set[str] = set()
        out: list[WebResult] = []
        failures = 0
        for one in searches:
            try:
                results = one(query)
            except Exception as exc:  # a provider down must not stop the others
                failures += 1
                log.warning("web_search_provider_failed", extra={"query": query, "error": str(exc)})
                continue
            for r in results:
                if r.url not in seen:
                    seen.add(r.url)
                    out.append(r)
        if failures == len(searches):
            raise RuntimeError("every search provider failed")
        return out

    return search


def discovery_queries(language: str) -> list[str]:
    """Queries for new recipes: world cuisine, Japan first, then Korea."""
    if language == "en":
        return ["easy Japanese family recipe", "easy Korean family recipe"]
    return ["recette japonaise facile famille", "recette coréenne facile famille"]
