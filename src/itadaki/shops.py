"""R-CHECK-01: finding a product at a store, and controlling that what was found is the right one.

The website of a store is found through the internet search of Administration, never by getting around what keeps
robots out: a page that refuses to be read is judged on its address and its title only. The barcode, often written in
the address, settles it; without it, name, brand, pack and « bio » are compared (domain/products.check). Nothing right:
the search goes on with other words.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import unquote, urljoin, urlsplit

from itadaki import webpage
from itadaki.domain import products as rules
from itadaki.domain.config import Store
from itadaki.domain.ingredients import key
from itadaki.engine.websearch import WebResult
from itadaki.openfoodfacts import amount_in

log = logging.getLogger("itadaki.shops")
PER_SEARCH = 6  # results looked at


class SearchDown(RuntimeError):
    """No internet search answered."""


@dataclass(frozen=True)
class Found:
    url: str
    name: str
    brand: str = ""
    ean: str = ""
    price: float | None = None
    image: str = ""  # R-PHOTO-05


def _product_block(node: Any) -> dict[str, Any] | None:
    """The schema.org Product of a page."""
    if isinstance(node, list):
        return next((p for x in node if (p := _product_block(x))), None)
    if not isinstance(node, dict):
        return None
    kinds = node.get("@type")
    if kinds == "Product" or (isinstance(kinds, list) and "Product" in kinds):
        return node
    return _product_block(node.get("@graph"))


def _price(offers: Any) -> float | None:
    for o in offers if isinstance(offers, list) else [offers]:
        if isinstance(o, dict) and str(o.get("priceCurrency") or "EUR") == "EUR":
            try:
                value = float(str(o.get("price") or o.get("lowPrice") or "").replace(",", "."))
            except ValueError:
                continue
            if 0 < value < 10_000:
                return round(value, 2)
    return None


def read_page(url: str, html: str) -> Found | None:
    """The product a page sells; None when it does not say it."""
    for block in webpage.json_blocks(html):
        try:
            p = _product_block(json.loads(block))
        except ValueError:
            continue  # a broken block: the next one
        if p is None:
            continue
        brand = p.get("brand")
        image = webpage.recipe_image(p)
        code = next((str(p[k]) for k in ("gtin13", "gtin", "gtin14", "gtin12", "gtin8") if p.get(k)), "")
        return Found(
            url,
            " ".join(str(p.get("name") or "").split())[:200] or webpage.read(url, html).title[:200],
            str((brand.get("name") if isinstance(brand, dict) else brand) or "")[:120],
            code if rules.valid_ean(code) else "",
            _price(p.get("offers")),
            urljoin(url, image) if image else "",
        )
    return None


def fetch(url: str) -> Found | None:
    html, final = webpage.download(url)
    return read_page(final, html)


def at_store(url: str, store: Store) -> bool:
    host = (urlsplit(url).hostname or "").lower()
    return bool(store.domain) and (host == store.domain or host.endswith("." + store.domain))


def ean_in(url: str) -> str:
    return next((c for c in re.findall(r"(?<!\d)\d{13}(?!\d)", unquote(url)) if rules.valid_ean(c)), "")


def queries(item: rules.Item) -> list[str]:
    """From the most precise to the widest."""
    size = f"{item.amount:g} {item.unit}" if item.amount else ""
    texts = [item.ean, f"{item.brand} {item.name} {size}", f"{item.brand} {item.name}", f"{key(item.name)} {size}"]
    return list(dict.fromkeys(t for x in texts if (t := " ".join(x.split()))))


def find(
    store: Store,
    item: rules.Item,
    search: Callable[[str], list[WebResult]],
    read: Callable[[str], Found | None] = fetch,
) -> dict[str, Any]:
    """The page of the product at the store, else the products close to it, the best first, to be looked at by someone.
    tried: number of searches made."""
    seen: dict[str, tuple[Found, rules.Check]] = {}
    refused = 0
    tried = failed = 0
    for query in queries(item):
        tried += 1
        try:
            results = search(f"{query} site:{store.domain}")
        except Exception as exc:
            log.warning("store_search_failed", extra={"store": store.id, "error": str(exc)})
            failed += 1
            continue
        for r in [x for x in results if at_store(x.url, store)][:PER_SEARCH]:
            if r.url in seen:
                continue
            title = re.split(r"\s[|–-]\s(?=[^|–-]*$)", r.title)[0]
            found = Found(r.url, " ".join(title.split())[:200], ean=ean_in(r.url))
            if not found.ean and refused < 2:
                try:
                    found = read(r.url) or found
                except Exception as exc:  # twice: the store refuses robots, its pages are not asked again
                    refused += 1
                    log.info("store_page_refused", extra={"store": store.id, "error": str(exc)})
            amount, unit = amount_in(found.name)
            if amount is None:  # often at the end of the title of the page, which is cut off from the name
                amount, unit = amount_in(r.title)
            verdict = rules.check(item, rules.Item(found.name, found.brand, found.ean, amount, unit))
            if verdict.verdict == "same":
                return {"match": found, "close": [], "tried": tried}
            seen[r.url] = (found, verdict)
        if sum(v.verdict == "equivalent" for _, v in seen.values()) >= 3:
            break
    if failed == tried:  # « nothing found » would be false: nothing was looked at
        raise SearchDown
    order = {"equivalent": 0, "unsure": 1}
    close = [(f, v) for f, v in seen.values() if v.verdict in order]
    close.sort(key=lambda x: order[x[1].verdict])
    return {"match": None, "close": close[:5], "tried": tried}
