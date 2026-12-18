"""Internet search for new recipe ideas: Tavily or SearXNG (Claude's own web search runs inside the LLM call)."""

from __future__ import annotations

import logging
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


def discovery_queries(language: str) -> list[str]:
    """Queries for new recipes: world cuisine, Japan first, then Korea."""
    if language == "en":
        return ["easy Japanese family recipe", "easy Korean family recipe"]
    return ["recette japonaise facile famille", "recette coréenne facile famille"]
