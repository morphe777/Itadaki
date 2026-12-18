"""Recipe photos (R-PHOTO-01..03).

- R-PHOTO-01: one photo per recipe, a file in <data_dir>/photos with a random name (a new photo = a new name, so
  browsers may cache a photo forever). Only JPEG, PNG and WebP, checked on their first bytes, 3 MB at most: the
  browser shrinks the picture (1024 px) before sending it.
- R-PHOTO-02: a picture found on the internet is downloaded by the server for the browser (same origin, so the
  browser can shrink it), only from public addresses: never from this machine or the local network.
- R-PHOTO-03: searching pictures of a dish asks every enabled search provider that can find images.
"""

from __future__ import annotations

import ipaddress
import re
import secrets
import socket
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import httpx
from fastapi import HTTPException

MAX_UPLOAD = 3 * 1024 * 1024
MAX_DOWNLOAD = 8 * 1024 * 1024
MAX_REDIRECTS = 3
NAME = re.compile(r"^[0-9]+-[0-9a-f]{16}\.(jpg|png|webp)$")
EXTENSIONS = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
MEDIA_TYPES = {v: k for k, v in EXTENSIONS.items()}


def sniff(data: bytes) -> str | None:
    """The image type read from the first bytes, None when it is not an image we take."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    return None


def folder(data_dir: Path) -> Path:
    path = data_dir / "photos"
    path.mkdir(parents=True, exist_ok=True)
    return path


def save(data_dir: Path, recipe_id: int, data: bytes) -> str:
    """R-PHOTO-01: store a photo, return its file name."""
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "photo too large (3 MB at most)")
    media = sniff(data)
    if media not in EXTENSIONS:
        raise HTTPException(415, "photo must be JPEG, PNG or WebP")
    name = f"{recipe_id}-{secrets.token_hex(8)}.{EXTENSIONS[media]}"
    (folder(data_dir) / name).write_bytes(data)
    return name


def remove(data_dir: Path, name: str) -> None:
    if name and NAME.match(name):
        (data_dir / "photos" / name).unlink(missing_ok=True)


def path_of(data_dir: Path, name: str) -> Path:
    if not NAME.match(name):
        raise HTTPException(404, "photo not found")
    path = data_dir / "photos" / name
    if not path.is_file():
        raise HTTPException(404, "photo not found")
    return path


def url_of(name: str) -> str:
    return f"/api/photos/{name}" if name else ""


# ---------------------------------------------------------------- R-PHOTO-02: download from the internet


def _public(host: str) -> bool:
    """True when every address of the host is a public one (no loopback, private, link-local, reserved…)."""
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        return False
    addresses = {info[4][0] for info in infos}
    return bool(addresses) and all(ipaddress.ip_address(str(a).split("%")[0]).is_global for a in addresses)


def check_url(url: str, what: str = "picture") -> None:
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise HTTPException(422, f"{what} address must start with http:// or https://")
    if not _public(parts.hostname):
        raise HTTPException(422, f"{what} address must be a public internet address")


def download(url: str) -> tuple[bytes, str]:
    """R-PHOTO-02: the picture at url (redirects checked one by one), with its type."""
    with httpx.Client(timeout=15, follow_redirects=False, headers={"User-Agent": "Itadaki"}) as client:
        for _ in range(MAX_REDIRECTS + 1):
            check_url(url)
            with client.stream("GET", url) as r:
                if r.is_redirect and "location" in r.headers:
                    url = urljoin(url, r.headers["location"])
                    continue
                if r.status_code != 200:
                    raise HTTPException(502, f"picture not available (HTTP {r.status_code})")
                data = b""
                for chunk in r.iter_bytes():
                    data += chunk
                    if len(data) > MAX_DOWNLOAD:
                        raise HTTPException(413, "picture too large (8 MB at most)")
            media = sniff(data)
            if media is None:
                raise HTTPException(415, "this address is not a picture")
            return data, media
    raise HTTPException(502, "too many redirects")
