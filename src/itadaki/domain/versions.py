"""Recipe versions (R-VERSION-01) and the rating scale (R-RATE-01). Deterministic, no AI (D-03)."""

from __future__ import annotations

from typing import Any

from itadaki.domain import ingredients

# R-RATE-01: three levels. failed = never proposed again; good = proposed as usual; again = proposed more often.
RATINGS = ("failed", "good", "again")


def _amount(i: dict[str, Any]) -> str:
    q = i.get("quantity")
    unit = str(i.get("unit") or "").strip()
    if q is None:
        return unit
    return f"{q:g} {unit}".strip()


def compare(main: list[dict[str, Any]], version: list[dict[str, Any]]) -> list[dict[str, str]]:
    """R-VERSION-01: ingredients added, removed or changed by a version, against the main recipe.

    Ingredients are matched by their shopping key (R-SHOP-02): « Carotte » and « carottes » are the same one.
    A change of quantity, unit or detail is « changed ». Order: the version's, then those removed.
    """
    left = {ingredients.key(str(i["name"])): i for i in main}
    out: list[dict[str, str]] = []
    seen: set[str] = set()
    for i in version:
        k = ingredients.key(str(i["name"]))
        seen.add(k)
        m = left.get(k)
        if m is None:
            out.append({"name": str(i["name"]), "change": "added", "main": "", "version": _amount(i)})
        elif _amount(m) != _amount(i) or (m.get("detail") or "") != (i.get("detail") or ""):
            out.append({"name": str(i["name"]), "change": "changed", "main": _amount(m), "version": _amount(i)})
    for k, m in left.items():
        if k not in seen:
            out.append({"name": str(m["name"]), "change": "removed", "main": _amount(m), "version": ""})
    return out
