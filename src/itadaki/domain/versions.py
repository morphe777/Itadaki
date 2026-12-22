"""Recipe versions (R-VERSION-01) and the rating scale (R-RATE-01). Deterministic, no AI (D-03)."""

from __future__ import annotations

import re
from difflib import SequenceMatcher
from typing import Any

from itadaki.domain import ingredients, units

# R-RATE-01: three levels. failed = never proposed again; improve = proposed after the others; again = proposed first.
RATINGS = ("failed", "improve", "again")


def _amount(i: dict[str, Any]) -> str:
    q = i.get("quantity")
    unit = units.tidy(str(i.get("unit") or ""), q)  # R-UNIT-01: another spelling is not a change
    if q is None:
        return unit
    return f"{q:g} {unit}".strip()


def _text(i: dict[str, Any], detail: bool) -> str:
    return " · ".join(x for x in (_amount(i), str(i.get("detail") or "") if detail else "") if x)


def compare_rows(
    main: list[dict[str, Any]], version: list[dict[str, Any]]
) -> tuple[list[dict[str, str]], list[dict[str, Any]]]:
    """R-VERSION-02: one line per ingredient of the version, in its order: change ("" | added | changed), main and
    version (the two amounts, with the detail when it differs); then the ingredients of the main recipe left out.

    Ingredients are matched by their shopping key (R-SHOP-02): « Carotte » and « carottes » are the same one."""
    left = [(ingredients.key(str(i["name"])), i) for i in main]
    rows: list[dict[str, str]] = []
    for i in version:
        name = str(i["name"])
        if not name.strip():  # a line being typed
            rows.append({"name": "", "change": "", "main": "", "version": ""})
            continue
        n = next((n for n, (k, _) in enumerate(left) if k == ingredients.key(name)), None)
        if n is None:
            rows.append({"name": name, "change": "added", "main": "", "version": _amount(i)})
            continue
        m = left.pop(n)[1]
        detail = (m.get("detail") or "") != (i.get("detail") or "")
        change = "changed" if detail or _amount(m) != _amount(i) else ""
        rows.append({"name": name, "change": change, "main": _text(m, detail), "version": _text(i, detail)})
    return rows, [m for _, m in left]


def compare(main: list[dict[str, Any]], version: list[dict[str, Any]]) -> list[dict[str, str]]:
    """R-VERSION-01: ingredients added, removed or changed by a version, against the main recipe.

    A change of quantity, unit or detail is « changed ». Order: the version's, then those removed.
    """
    rows, removed = compare_rows(main, version)
    gone = [{"name": str(m["name"]), "change": "removed", "main": _amount(m), "version": ""} for m in removed]
    return [r for r in rows if r["change"]] + gone


_SAME_STEP = 0.5  # from this likeness on, two steps are the same one, changed


def _words(main: str, version: str) -> list[dict[str, str]]:
    """The words of a changed step: text, change ("" | added | removed)."""
    a, b = (re.findall(r"\s+|\w+|[^\w\s]", text) for text in (main, version))
    parts = []
    for op, a1, a2, b1, b2 in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal":
            parts.append({"text": "".join(b[b1:b2]), "change": ""})
            continue
        for text, change in (("".join(a[a1:a2]), "removed"), ("".join(b[b1:b2]), "added")):
            if text:
                parts.append({"text": text, "change": change})
    return parts


def compare_steps(main: list[str], version: list[str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """R-VERSION-02: one line per step of the version: change ("" | added | changed) and, when changed, its words; then
    the steps of the main recipe left out, with their place (index in the main recipe)."""
    a, b = [" ".join(s.split()) for s in main], [" ".join(s.split()) for s in version]
    rows: list[dict[str, Any]] = [{"change": "added" if s else "", "parts": []} for s in b]
    removed: list[int] = []
    for op, a1, a2, b1, b2 in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal":
            for n in range(b1, b2):
                rows[n]["change"] = ""
            continue
        free = list(range(a1, a2))
        for n in range(b1, b2):  # in order: a step is compared with the closest one not passed yet
            likeness = [(SequenceMatcher(None, a[m], b[n], autojunk=False).ratio(), -m) for m in free]
            if not likeness or max(likeness)[0] < _SAME_STEP:
                continue
            m = -max(likeness)[1]
            rows[n] = {"change": "changed", "parts": _words(a[m], b[n])}
            removed += [x for x in free if x < m]
            free = [x for x in free if x > m]
        removed += free
    return rows, [{"position": n, "text": main[n]} for n in sorted(removed)]
