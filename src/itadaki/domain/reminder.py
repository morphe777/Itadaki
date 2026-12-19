"""Morning rating reminder (R-PUSH-01). Deterministic, no AI (D-03).

Every morning at the hour set in Administration (Paris time), a notification is sent to the devices that turned
notifications on, when a meal of yesterday has a dish and no rating. The task counts as done for the day only when
it succeeded (nothing to send also counts); after a failure it is tried again every 15 minutes, and the failure is
shown in the footer until a send succeeds.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta

RETRY = timedelta(minutes=15)


def parse_hour(text: str) -> time | None:
    """« 09:00 » → 09:00; "" (reminder off) or an unreadable value → None."""
    try:
        h, m = text.strip().split(":")
        return time(int(h), int(m))
    except ValueError:
        return None


def due(
    now_paris: datetime,
    hour: str,
    last_done: date | None,
    last_attempt: datetime | None,
    retry: timedelta = RETRY,
) -> bool:
    """R-PUSH-01: the task of today is due: its hour has passed, it is not done yet, no try in the last 15 min
    (``retry``)."""
    at = parse_hour(hour)
    if at is None or now_paris.time() < at or last_done == now_paris.date():
        return False
    return last_attempt is None or now_paris - last_attempt >= retry


def message(labels: list[str], language: str) -> tuple[str, str]:
    """Title and text of the notification, for the dishes of yesterday not rated yet."""
    if language == "en":
        if len(labels) == 1:
            return "Itadaki", f"How was “{labels[0]}” yesterday? Rate it in two taps."
        return "Itadaki", f"{len(labels)} meals of yesterday to rate, in two taps."
    if len(labels) == 1:
        return "Itadaki", f"Comment était « {labels[0]} » hier ? À noter en deux taps."
    return "Itadaki", f"{len(labels)} repas d'hier à noter, en deux taps."
