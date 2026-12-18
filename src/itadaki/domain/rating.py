"""Meal ratings (R-RATE-01). Deterministic, no AI (D-03).

A past meal with a dish is rated in two taps: Failed, Good or Make again. The rating is that of the whole meal
(not per person). It is kept on the meal, and on the recipe as its last rating; a composed plate keeps it on the
meal (its combination of components).
"""

from __future__ import annotations

from datetime import date, timedelta

from itadaki.domain.versions import RATINGS

PENDING_DAYS = 7  # meals of the last 7 days, before today, can still be rated from the « Rate » page

__all__ = ["PENDING_DAYS", "RATINGS", "pending_window", "status_after"]


def status_after(status: str, rating: str) -> str:
    """R-RATE-01: Failed makes the recipe failed (never proposed again); Good or Make again validates one to test."""
    if rating == "failed":
        return "failed"
    if rating in ("good", "again") and status == "to_test":
        return "validated"
    return status


def pending_window(today: date) -> tuple[date, date]:
    """First and last day (inclusive) of the meals still to rate: the last 7 days, today excluded."""
    return today - timedelta(days=PENDING_DAYS), today - timedelta(days=1)
