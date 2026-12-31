"""Meal ratings (R-RATE-01). Deterministic, no AI (D-03).

A past meal with a dish is rated in two taps: Failed, To improve or Make again. The rating is that of the whole meal
(not per person). It is kept on the meal, and it becomes the status of what was eaten:

- recipe: failed = never proposed again; improve = proposed after the others; again = proposed first. A recipe never
  rated is a discovery, however it entered the base.
- composed plate (R-PLATE-04): failed = this combination is never proposed again; again = a known plate, kept with the
  recipes; improve = forgotten.

R-RATE-03: a meal that was not made after all is « skipped ». It is no longer asked, its dish keeps its status and does
not count as served.

R-RATE-04: a rating can be changed or taken back. The most recent meal of a dish decides its status; when its rating is
taken back, the dish gets back the status it had before.
"""

from __future__ import annotations

from datetime import date, timedelta

from itadaki.domain.versions import RATINGS

PENDING_DAYS = 7  # meals of the last 7 days, before today, can still be rated from the « Rate » page
DISCOVERY = "discovery"
SKIPPED = "skipped"  # R-RATE-03: of a meal only, never of a recipe or a plate
STATUSES = (DISCOVERY, *RATINGS)
KNOWN = ("improve", "again")

__all__ = ["DISCOVERY", "KNOWN", "PENDING_DAYS", "RATINGS", "SKIPPED", "STATUSES", "pending_window"]


def pending_window(today: date) -> tuple[date, date]:
    """First and last day (inclusive) of the meals still to rate: the last 7 days, today excluded."""
    return today - timedelta(days=PENDING_DAYS), today - timedelta(days=1)
