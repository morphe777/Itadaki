"""A made-up drive invoice, as a real PDF: monospaced text, so that its columns are those of the text."""

from __future__ import annotations

COLUMNS = "{:<26}{:<70}{:>5}{:>8}{:>9}{:>9}{:>9}{:>9}{:>9}"


def row(ean, label, ordered, delivered, price, total, vat="5.5", discount=""):
    return COLUMNS.format(ean, label, ordered, delivered, vat, f"{price:.2f}", f"{price:.2f}", discount, f"{total:.2f}")


def pages(number="900000001", day="03/11/2026", before="13.20", paid="12.70"):
    head = COLUMNS.format("    Code EAN13", "Libellé", "Cdée", "Livrée", "TVA%", "HT", "TTC", "", "TTC")
    go_on = " " * 26
    return [
        [
            f" Date de commande :          {day}                       N° de commande :         {number}",
            head,
            " EPICERIE",
            row("2000000000015", "Biscuits test MARQUE", 2, 2, 2.50, 4.50, discount="0.50"),
            f"{go_on}ALPHA",
            row("2000000000039", "Riz test BIO VILLAGE", 1, 1, 3.00, 3.00),
            " FRUITS ET LEGUMES",
            row("2000000000046", "Oignon Jaune vrac", 0, 1, 1.20, 1.20),
            f"{go_on}0.22 kg à 5.45/kg",
            " La présente facture simplifiée sera payable à l'échéance figurant sur la facture.",
            " MENTIONS",
        ],
        [
            head,
            " CONFORT DE LA MAISON",
            row("9713236189234", "Sacs réutilisables consignés Drive", 12, 5, 0.80, 4.00, vat="20.0"),
            f"{go_on} Nb sac(s) livré(s) 5.0 / Nb sac(s) rendu(s) 9.0",
            f" Total panier TTC (avant remises)      {before} €",
            f" Montant Net payé (en euros)      {paid} €",
        ],
        [
            head,
            row("9713236189234", "Sacs réutilisables consignés Drive", 12, 5, 0.80, 4.00, vat="20.0"),
            row("2000000000053", "Lait test", 4, 0, 1.10, 0.00),
        ],
    ]


def pdf(content: list[list[str]]) -> bytes:
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b""]
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")
    kids = []
    for lines in content:
        text = b"BT /F1 6 Tf 10 TL 20 580 Td\n"
        for line in lines:
            safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            text += b"(" + safe.encode("cp1252") + b") Tj T*\n"
        text += b"ET"
        objects.append(b"<< /Length %d >>\nstream\n" % len(text) + text + b"\nendstream")
        stream = len(objects)
        objects.append(
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Contents %d 0 R "
            b"/Resources << /Font << /F1 3 0 R >> >> >>" % stream
        )
        kids.append(len(objects))
    objects[1] = b"<< /Type /Pages /Count %d /Kids [%s] >>" % (len(kids), b" ".join(b"%d 0 R" % k for k in kids))
    out, offsets = b"%PDF-1.4\n", []
    for n, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % n + body + b"\nendobj\n"
    start = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
    return out + b"trailer << /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % (len(objects) + 1, start)
