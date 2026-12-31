"""Steps of a recipe and kitchen mode (R-COOK-01, R-STEPS-02 to 04). No AI (D-03).

R-STEPS-02: the steps are written in a small Markdown, one line = one step:

    ## Viande                         title above the next step
    Cuire le **bœuf** 10 min.         bold, *italic*; a bold ingredient is found in the list of the kitchen
    - Remuer                          bullet of the step above
    > Meilleur la veille              tip of the step above

Nothing else means anything: no HTML, no picture, no link. A recipe keeps one text per step: its title, its line, its
bullets and tips. The form, the kitchen and the timers all read them here.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Any

from itadaki.domain.ingredients import fold

# « 20 min », « 6 minutes », « 20 à 30 minutes » (the shorter: check, then go on), « 1 h », « 1 h 30 », « 2 heures »;
# « 2 h 180 °C » is two hours.
_DURATION = re.compile(
    r"(?P<h>\d+)\s*(?:h|heures?)\b(?:\s*(?P<hm>\d{1,2})(?!\d|\s*°))?"
    r"|(?P<m>\d+)(?:\s*(?:à|-|ou)\s*\d+)?\s*(?:min\b|minutes?\b|mn\b)",
    re.IGNORECASE,
)
_NUMBER = re.compile(r"^\d{1,2}\s?[.)]\s+")
_MARKS = re.compile(r"\*\*(?P<bold>[^*\n]+)\*\*|\*(?P<italic>[^\s*](?:[^*\n]*[^\s*])?)\*")
_TITLE, _BULLET, _TIP = "## ", "- ", "> "


# ---------------------------------------------------------------- the text of the steps (R-STEPS-02)


def regroup(steps: Sequence[str]) -> list[str]:
    """R-STEPS-02: one text per step, whatever the way the lines come: the number in front goes away, a title goes
    with the step below, a bullet or a tip with the step above. A title with nothing below is kept."""
    out: list[str] = []
    title = ""
    for line in (" ".join(x.split()) for s in steps for x in s.splitlines()):
        if not line or line == _TITLE.strip():
            continue
        if line.startswith(_TITLE):
            if title:
                out.append(title)
            title = line
        elif line.startswith((_BULLET, _TIP)) and out and not title:
            out[-1] += f"\n{line}"
        else:
            text = _NUMBER.sub("", line)
            out.append(f"{title}\n{text}" if title else text)
            title = ""
    return [*out, title] if title else out


# ---------------------------------------------------------------- quantities (R-COOK-02)

_AMOUNT = r"(\d+(?:[.,]\d+)?)[ \u00a0]?(kg|g|ml|cl|l|c\. à s\.|c\. à c\.)(?![a-zà-ÿ])"
_IN_STEP = re.compile(_AMOUNT + r"(?= (?:de |d['’])\*\*)")
_IN_DETAIL = re.compile(_AMOUNT)
_PLURAL = ("pièce", "gousse")


def _number(text: str) -> float:
    return float(text.replace(",", "."))


def rounded(quantity: float, unit: str) -> str:
    """R-COOK-02: whole grams and millilitres, one decimal for the rest."""
    return f"{round(quantity + 1e-9) if unit in ('g', 'ml') else round(quantity + 1e-9, 1):.10g}".replace(".", ",")


def amount(quantity: float | None, unit: str, scaled: bool) -> str:
    """What is shown of an ingredient. scaled: not for the number of people the recipe is written for."""
    if quantity is None:
        return ""
    number = rounded(quantity, unit) if scaled else f"{round(quantity, 2):.10g}".replace(".", ",")
    return f"{number}\u00a0{unit}{'s' if unit in _PLURAL and quantity >= 2 else ''}".strip()


def scale_step(text: str, factor: float) -> str:
    """R-COOK-02: a quantity written in a step follows the guests only before « de » and an ingredient in bold. « 30 min
    par 500 g » or « un poulet de 1,5 kg » never change."""
    if factor == 1:
        return text
    return _IN_STEP.sub(lambda m: f"{rounded(_number(m[1]) * factor, m[2])}\u00a0{m[2]}", text)


def scale_detail(detail: str, quantity: float | None, unit: str, factor: float) -> str:
    """R-COOK-02: « 50 g purée, 25 g viande » of 75 g of butter: they follow only when they add up to the quantity."""
    found = _IN_DETAIL.findall(detail)
    if factor == 1 or quantity is None or not found or any(u != unit for _, u in found):
        return detail
    if abs(sum(_number(q) for q, _ in found) - quantity) > 1e-6:
        return detail
    return _IN_DETAIL.sub(lambda m: f"{rounded(_number(m[1]) * factor, m[2])}\u00a0{m[2]}", detail)


# ---------------------------------------------------------------- names


def _key(text: str) -> str:
    """Words without capitals, accents nor plural."""
    return " ".join(re.sub(r"(?<=.)[sx]$", "", w) for w in re.findall(r"[a-z]+", fold(text)))


def _place(name: str, text: str) -> int:
    k = _key(name)
    return f" {_key(text)} ".find(f" {k} ") if k else -1


def used(text: str, names: Sequence[str]) -> list[int]:
    """R-COOK-03: the ingredients of a step: a word in bold is their name, or its beginning (« gruyère » for
    « Gruyère râpé »)."""
    bold = {_key(m["bold"]) for m in _MARKS.finditer(text) if m["bold"]} - {""}
    keys = [_key(n) for n in names]
    return [n for n, k in enumerate(keys) if any(k == b or k.startswith(f"{b} ") for b in bold)]


# ---------------------------------------------------------------- timers (R-COOK-01, R-COOK-04)


def _minutes(m: re.Match[str]) -> int:
    return int(m["h"]) * 60 + int(m["hm"] or 0) if m["h"] else int(m["m"])


def _durations(text: str) -> list[re.Match[str]]:
    return [m for m in _DURATION.finditer(text) if 0 < _minutes(m) <= 24 * 60]


def timers(step: str) -> list[int]:
    """R-COOK-01: the durations written in a step, in minutes, in their order. The same one twice: two tasks."""
    return [_minutes(m) for m in _durations(step)]


_VERB = r"(?=(?:(?:le|la|les)\s)?[a-zà-ÿ]{2,}(?:er|ir|re)\b)"
_CUT_BEFORE = re.compile(rf"[.;:](?:\s|$)|,\s|\spuis\s|^puis\s|\set\s(?:de\s)?{_VERB}", re.IGNORECASE)
_CUT_AFTER = re.compile(rf"[.;:](?:\s|$)|,(?:\s|$)|\spuis\s|\set\s{_VERB}", re.IGNORECASE)


def _capital(text: str) -> str:
    return text[:1].upper() + text[1:]


def timer_names(text: str, names: Sequence[str]) -> list[str]:
    """R-COOK-04: what each timer of a step is about: the part of the sentence its duration is in, after the first
    ingredient named since the duration before when it names none (« Bœuf haché : cuire en remuant »)."""
    plain = _MARKS.sub(lambda m: m["bold"] or m["italic"], text)
    # Brackets go away, unless what they hold is a duration: « au four (20 min) ».
    plain = re.sub(r"\s?\(([^)]*)\)", lambda m: f", {m[1]}," if _durations(m[1]) else "", plain)
    out, seen = [], 0
    for m in _durations(plain):
        before, after = plain[: m.start()], plain[m.end() :]
        cuts = list(_CUT_BEFORE.finditer(before))
        end = _CUT_AFTER.search(after)
        head = re.sub(
            r"\s*\b(?:environ|pendant|durant)\s*$", "", before[cuts[-1].end() :] if cuts else before, flags=re.I
        )
        tail = re.sub(r"^\s*(?:environ|de plus)\b", "", after[: end.start()] if end else after, flags=re.I)
        name = re.sub(r"^puis\s", "", " ".join(f"{head} {tail}".split()).strip(" .,;:"), flags=re.I)
        if name and not any(_place(n, name) >= 0 for n in names):
            cited = sorted((p, n) for n in names if (p := _place(n, before[seen:])) >= 0)
            if cited:
                name = f"{cited[0][1]} : {name[0].lower()}{name[1:]}"
        if len(name.split()) < 2 or re.match(r"(?:par|ou)\s", name, re.I) or _durations(name):
            rest = re.sub(
                rf"(?:\s*(?:\bou\b|:|,))*\s*(?:{_DURATION.pattern.replace('?P<', '?P<_')})", "", plain, flags=re.I
            )
            name = re.split(r"\.(?:\s|$)", rest)[0].strip(" .,;:")
        seen = m.end() + (end.start() if end else len(after))
        out.append(_capital(name) or _capital(plain.strip()))
    return out


# ---------------------------------------------------------------- what is shown


def runs(text: str, durations: bool = True) -> list[dict[str, Any]]:
    """A line as it is shown: its pieces of text, bold, italic, or a duration (minutes), which gets a timer."""
    pieces: list[tuple[str, str]] = []
    at = 0
    for m in _MARKS.finditer(text):
        pieces += [(text[at : m.start()], ""), (m["bold"] or m["italic"], "bold" if m["bold"] else "italic")]
        at = m.end()
    pieces.append((text[at:], ""))
    plain = "".join(t for t, _ in pieces)
    spans = [(m.start(), m.end(), _minutes(m)) for m in _durations(plain) if durations]
    out: list[dict[str, Any]] = []
    start = 0
    for piece, mark in pieces:
        end, pos = start + len(piece), start
        for a, b, minutes in spans:
            if start <= a < end:  # a duration that starts here is shown whole, even when a mark ends inside it
                out.append({"text": plain[pos:a], "mark": mark})
                out.append({"text": plain[a:b], "mark": "", "minutes": minutes})
                pos = b
            elif a < start < b:
                pos = min(b, end)
        out.append({"text": plain[pos:end] if pos < end else "", "mark": mark})
        start = end
    return [r for r in out if r["text"]]


def read(steps: Sequence[str], names: Sequence[str], factor: float = 1) -> list[dict[str, Any]]:
    """R-STEPS-02: the steps, ready to be shown. names: the ingredients of the recipe. title: only on the first step of
    a part; part: the one the step belongs to. The tips have no timer: nothing is started there."""
    out: list[dict[str, Any]] = []
    part = ""
    for step in steps:
        title = ""
        lines: list[tuple[str, str]] = []
        for raw in scale_step(step, factor).splitlines():
            line = raw.strip()
            if line.startswith(_TITLE) and not lines:
                title = line[len(_TITLE) :].strip()
            elif line and line.startswith((_BULLET, _TIP)) and lines:
                lines.append(("tip" if line.startswith(_TIP) else "bullet", line[2:].strip()))
            elif line:
                lines.append(("text", line if lines else _NUMBER.sub("", line)))
        part = title or part
        if not lines:
            continue
        todo = [text for kind, text in lines if kind != "tip"]
        found = [
            {"minutes": minutes, "name": name}
            for text in todo
            for minutes, name in zip(timers(_plain(text)), timer_names(text, names), strict=True)
        ]
        out.append(
            {
                "title": title,
                "part": part,
                "text": lines[0][1],
                "lines": [
                    {"kind": kind, "runs": runs(text) if kind != "tip" else runs(text, durations=False)}
                    for kind, text in lines
                ],
                "timers": found,
                "uses": used("\n".join(todo), names),
            }
        )
    return out


def _plain(text: str) -> str:
    return _MARKS.sub(lambda m: m["bold"] or m["italic"], text)
