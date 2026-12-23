"""R-TLS-01: certificates accepted from the servers set in Administration (OpenAI-compatible API, SearXNG).

httpx knows the public authorities only. A server of the local network often has a certificate signed by a private
authority: those of the system are accepted too, and the ones of ``ca.crt`` (PEM) in the data folder, for the image."""

from __future__ import annotations

import ssl
from functools import lru_cache
from pathlib import Path

import httpx

from itadaki.config import Settings


def trusted() -> ssl.SSLContext:
    path = Settings().data_dir / "ca.crt"
    return _context(path, path.stat().st_mtime_ns if path.is_file() else None)


@lru_cache(maxsize=2)
def _context(path: Path, changed: int | None) -> ssl.SSLContext:
    """Kept until the file changes: reading the authorities takes time."""
    context = httpx.create_ssl_context()
    context.load_default_certs()
    if changed is not None:
        context.load_verify_locations(cafile=path)
    return context
