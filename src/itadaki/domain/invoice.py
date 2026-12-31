"""R-INV-01: reading a Carrefour Drive invoice (text of the PDF). Deterministic, no AI (D-03).

An invoice is taken whole or refused: the lines read must add up to the total printed on it. Traps of the format: a
label goes on under its line, or begins above it; a line delivered in part, and the bags, are printed twice, but the
same line twice under its section is two purchases;
« delivered 0 » is a product that was missing; « ordered 0 » is one sent in place of another.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from datetime import date

from itadaki.domain.ingredients import fold

_MONEY = r"-?\d+\.\d\d"
_ROW = re.compile(
    rf"^\s*(\d{{8,14}})\s+(\S.*?)\s+(\d+)\s+(\d+)\s+(\d{{1,2}}\.\d)\s+({_MONEY})\s+({_MONEY})(?:\s+{_MONEY})?\s+({_MONEY})\s*$"
)
_BAG = "sacs reutilisables"
# What a producer or a label adds in capitals before the brand: not a part of it.
_NOT_BRAND = {"MG", "AOP", "AOC", "IGP", "ASC", "MSC", "UHT", "XL", "XXL"}


class InvoiceError(ValueError):
    """An invoice refused (R-INV-01). reason: format (not one of ours) | total (its lines do not add up). about: what
    could still be read of it, for the user to find it again (R-INV-03)."""

    def __init__(self, message: str, reason: str, **about: str | float) -> None:
        super().__init__(message)
        self.reason = reason
        self.about = about


@dataclass(frozen=True)
class InvoiceLine:
    ean: str
    label: str
    ordered: int
    delivered: int
    vat: float
    price: float  # one unit, VAT included, before discount
    section: str
    grams: float | None = None  # weighed product: « 0.22 kg à 22.50/kg »


@dataclass(frozen=True)
class Invoice:
    number: str
    day: date
    paid: float
    lines: list[InvoiceLine]


def _amount(pattern: str, text: str) -> float | None:
    m = re.search(pattern + rf"\s+({_MONEY})", text)
    return float(m[1]) if m else None


def _is_section(line: str) -> bool:
    return bool(re.fullmatch(r"[A-ZÉÈÊ][A-ZÉÈÊ .,'&/-]{3,}", line))


def split_brand(label: str) -> tuple[str, str]:
    """« Comté 12 Mois AOP REFLETS DE FRANCE » → (« Comté 12 Mois AOP », « REFLETS DE FRANCE »): the brand is what
    ends the label in capitals."""
    words = label.split()
    n = len(words)
    while n and re.fullmatch(r"[A-ZÀ-Ý0-9][A-ZÀ-Ý0-9.'’&-]*", words[n - 1]) and re.search(r"[A-ZÀ-Ý]", words[n - 1]):
        n -= 1
    while n < len(words) and words[n] in _NOT_BRAND:
        n += 1
    if n == 0:
        return label, ""
    return " ".join(words[:n]), " ".join(words[n:])


def parse(text: str) -> Invoice:
    number = re.search(r"N° de commande\s*:\s*(\d+)", text)
    day = re.search(r"Date de commande\s*:\s*(\d\d)/(\d\d)/(\d{4})", text)
    before = _amount(r"Total panier TTC \(avant remises\)", text)
    paid = _amount(r"Montant Net payé \(en euros\)", text)
    if number is None or day is None or before is None or paid is None:
        raise InvoiceError("this file is not a Carrefour Drive invoice", "format")
    lines: list[InvoiceLine] = []
    section = ""
    for page in text.split("\f"):
        in_table = False
        after_row = False
        head = ""  # beginning of a label, printed above its line
        rows = page.splitlines()
        for n, raw in enumerate(rows):
            line = " ".join(raw.split())
            if not line:
                continue
            if "Code EAN13" in line:
                # Each table names its sections, except the one of the missing articles.
                in_table, after_row, section = True, False, ""
                continue
            if not in_table:
                continue
            if m := _ROW.match(raw):
                label = " ".join(f"{head} {m[2]}".split())
                head = ""
                row = InvoiceLine(m[1], label, int(m[3]), int(m[4]), float(m[5]), float(m[7]), section)
                lines.append(row)
                after_row = True
            elif line.startswith(("La présente facture", "Total", "Montant")):
                in_table = False
            elif after_row and (w := re.match(r"(\d+\.\d+) kg à ", line)):
                lines[-1] = replace(lines[-1], grams=round(float(w[1]) * 1000))
            elif not raw[:20].strip() and n and not rows[n - 1].strip() and _ROW.match("".join(rows[n + 1 : n + 2])):
                head = line  # an empty line above, none below: it belongs to the next line
            elif raw[:20].strip() == "" and after_row and not line.startswith("Nb sac"):
                lines[-1] = replace(lines[-1], label=f"{lines[-1].label} {line}")  # the label goes on
                after_row = False
            elif raw[:20].strip():  # a section or a sentence: the label is over, what follows is not a part of it
                section, after_row = line if _is_section(line) else section, False
    # The table of what was not delivered as ordered comes last, without section: a line of it already read is not a
    # second purchase. In the other tables, the same line twice is two purchases (two packs of the same weight).
    unique: list[InvoiceLine] = []
    seen: set[tuple[str, int, int, float]] = set()
    for x in lines:
        key = (x.ean, x.ordered, x.delivered, x.price)
        if x.section or key not in seen:
            unique.append(x)
        seen.add(key)
    total = sum(x.price * x.delivered for x in unique)
    if abs(total - before) > 0.02:
        raise InvoiceError(
            "the lines read do not add up to the total of this invoice",
            "total",
            number=number[1],
            day=f"{day[3]}-{day[2]}-{day[1]}",
            read=round(total, 2),
            printed=before,
        )
    kept = [x for x in unique if not fold(x.label).startswith(_BAG)]
    return Invoice(number[1], date(int(day[3]), int(day[2]), int(day[1])), paid, kept)
