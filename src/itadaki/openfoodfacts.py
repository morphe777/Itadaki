"""R-FOOD-01: what Open Food Facts knows of a product: scores, composition, shops. Free, no key.

Reading by barcode: https://openfoodfacts.github.io/openfoodfacts-server/api/ ; search: search.openfoodfacts.org ;
prices noted by people in shops: https://prices.openfoodfacts.org/api/docs. When it says it is busy, the caller stops
and comes back later: it is a shared, volunteer service.
"""

from __future__ import annotations

import re
from typing import Any

import httpx

from itadaki.domain import shopping
from itadaki.domain.units import PIECE, UNITS, find
from itadaki.tls import trusted

HEADERS = {"User-Agent": "Itadaki (self-hosted family menus)"}
FIELDS = (
    "code,product_name,product_name_fr,brands,quantity,product_quantity,product_quantity_unit,nutriscore_grade,"
    "nova_group,ecoscore_grade,environmental_score_grade,additives_tags,labels_tags,ingredients_text_fr,"
    "ingredients_text,nutriments,categories_tags,stores_tags,image_front_small_url"
)
NUTRIMENTS = {
    "energy": "energy-kcal_100g",
    "sugars": "sugars_100g",
    "saturated": "saturated-fat_100g",
    "salt": "salt_100g",
    "fiber": "fiber_100g",
    "proteins": "proteins_100g",
}


class Busy(RuntimeError):
    """Open Food Facts asks to wait."""


def _grade(value: Any) -> str:
    text = str(value or "").lower()
    if text == "a-plus":
        return "a"
    if text == "f":  # the Green-Score has an F since 2024; the app compares A to E
        return "e"
    return text if text in ("a", "b", "c", "d", "e") else ""


def amount_in(text: str) -> tuple[float | None, str]:
    """What a pack holds, read in a text: « 6 x 25 cl » → 150 cl, « 425 g » → 425 g, « 12 œufs » → nothing."""
    m = re.search(r"(?:(\d+)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|l)\b", text, re.IGNORECASE)
    if not m:
        return None, ""
    return round(int(m[1] or 1) * float(m[2].replace(",", ".")), 3), m[3].lower()


def _list(value: Any) -> list[str]:
    if isinstance(value, str):
        value = value.split(",")
    return [str(x).strip() for x in value or [] if str(x).strip()]


def tidy(p: dict[str, Any]) -> dict[str, Any]:
    """One product, of the reading or of the search, in the words of the app."""
    amount, unit = None, ""
    try:
        amount = float(p.get("product_quantity") or 0) or None
    except (TypeError, ValueError):
        amount = None
    if amount is not None:
        unit = find(str(p.get("product_quantity_unit") or "g")) or "g"
        unit = unit if unit in UNITS and unit != PIECE else "g"
    else:
        amount, unit = amount_in(str(p.get("quantity") or ""))
    brands = [b.split(":", 1)[-1].replace("-", " ") for b in _list(p.get("brands"))]
    labels = _list(p.get("labels_tags"))
    raw = p.get("nutriments") or {}
    nova = p.get("nova_group")
    return {
        "ean": str(p.get("code") or ""),
        "name": str(p.get("product_name_fr") or p.get("product_name") or "").strip()[:200],
        "brand": (brands[0] if brands else "")[:120],
        "amount": amount,
        "amount_unit": unit,
        "nutriscore": _grade(p.get("nutriscore_grade")),
        "nova": int(str(nova)) if str(nova or "") in ("1", "2", "3", "4") else None,
        "green": _grade(p.get("ecoscore_grade") or p.get("environmental_score_grade")),
        "additives": [a.split(":")[-1].upper() for a in _list(p.get("additives_tags"))],
        "bio": any(x in ("en:organic", "en:eu-organic", "fr:ab-agriculture-biologique") for x in labels),
        "composition": str(p.get("ingredients_text_fr") or p.get("ingredients_text") or "").strip()[:4000],
        "nutriments": {k: raw[v] for k, v in NUTRIMENTS.items() if isinstance(raw.get(v), int | float)},
        "categories": [c for c in _list(p.get("categories_tags") or p.get("categories")) if ":" in c],
        "stores": _list(p.get("stores_tags") or p.get("stores")),
        "image": str(p.get("image_front_small_url") or ""),
        "scans": int(p.get("unique_scans_n") or 0),
    }


def _term(text: str) -> str:
    """Letters and figures only: the rest has a meaning for the search engine."""
    return " ".join(re.findall(r"\w+", text))


class OpenFoodFacts:
    def _get(self, url: str, params: dict[str, Any]) -> Any:
        r = httpx.get(url, params=params, headers=HEADERS, timeout=20, verify=trusted(), follow_redirects=True)
        if r.status_code in (429, 502, 503, 504):
            raise Busy(f"HTTP {r.status_code}")
        if r.status_code == 404:
            return None
        r.raise_for_status()
        return r.json()

    def product(self, ean: str) -> dict[str, Any] | None:
        """product_type=all: hygiene and household products too, redirected to the sister bases (Open Beauty Facts, Open
        Products Facts)."""
        params = {"fields": FIELDS, "product_type": "all"}
        data = self._get(f"https://world.openfoodfacts.org/api/v2/product/{ean}", params)
        if not data or data.get("status") != 1:
            return None
        return tidy({"code": ean, **data["product"]})

    def search(self, words: str = "", category: str = "", stores: list[str] | None = None) -> list[dict[str, Any]]:
        """At most 50 products sold in France, those people look at most first."""
        parts = [_term(words)] if words else []
        if category:
            parts.append(f'categories:"{category}"')
        names = [shopping.normalize_name(s).replace(" ", "-") for s in stores or []]
        if names:
            parts.append("stores:(" + " OR ".join(f'"{n}"' for n in names) + ")")
        parts.append('countries:"en:france"')
        params = {"q": " AND ".join(parts), "page_size": 50, "langs": "fr", "sort_by": "-unique_scans_n"}
        data = self._get("https://search.openfoodfacts.org/search", params) or {}
        found = [tidy(p) for p in data.get("hits", [])]
        return [p for p in found if p["name"] and p["ean"]]

    def prices(self, ean: str) -> list[dict[str, Any]]:
        """Prices seen in shops, the last ones first."""
        data = self._get(
            "https://prices.openfoodfacts.org/api/v1/prices",
            {"product_code": ean, "currency": "EUR", "order_by": "-date", "size": 20},
        )
        return [
            {"price": float(x["price"]), "day": x["date"], "store": (x.get("location") or {}).get("osm_name") or ""}
            for x in (data or {}).get("items", [])
            if x.get("price") and x.get("date")
        ]
