"""Itadaki: weekly family menus and shopping list."""

from importlib.metadata import PackageNotFoundError, version

try:
    __version__ = version("itadaki")
except PackageNotFoundError:  # pragma: no cover - source tree without install
    __version__ = "0.0.0"
