"""Recipe photos (R-PHOTO-01..03).

- R-PHOTO-01: one photo per recipe, a file in <data_dir>/photos with a random name (a new photo = a new name, so
  browsers may cache a photo forever). Only JPEG, PNG and WebP, checked on their first bytes, 3 MB at most: the
  browser shrinks a big picture before sending it.
- R-PHOTO-04: whatever its source, a photo that is too big is made lighter by the server: 1600 px at most, JPEG of high
  quality. Never enlarged; one that is already light is kept as it is, untouched.
- R-PHOTO-02: a picture found on the internet is downloaded by the server for the browser (same origin, so the
  browser can shrink it), only from public addresses: never from this machine or the local network.
- R-PHOTO-03: searching pictures of a dish asks every enabled search provider that can find images.
- R-PHOTO-05: the photo of a product: the one chosen by the user, else the one of Open Food Facts; when there is none,
  the one of its page at a store is taken as soon as that page is read. Never picked alone in an internet search.
"""

from __future__ import annotations

import io
import ipaddress
import logging
import re
import secrets
import socket
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import httpx
from fastapi import HTTPException
from PIL import Image, ImageOps

log = logging.getLogger("itadaki.photos")

MAX_UPLOAD = 3 * 1024 * 1024
MAX_DOWNLOAD = 8 * 1024 * 1024
MAX_REDIRECTS = 3
# R-PHOTO-04: twice the widest place a photo is shown at, so that it stays sharp on a high-density screen.
MAX_SIDE = 1600
LIGHT = 500 * 1024  # under this weight and size, nothing to gain: every new JPEG would only lose quality
QUALITY = 88
MAX_PIXELS = 60_000_000  # a small file can hide a huge picture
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


def lighten(data: bytes) -> bytes:
    """R-PHOTO-04: the same picture, at most MAX_SIDE wide or high; the very same bytes when it is light already or
    when nothing is gained. ValueError when it cannot be read."""
    try:
        with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP")) as im:
            if im.width * im.height > MAX_PIXELS:
                raise ValueError("picture too large")
            big = max(im.size) > MAX_SIDE
            im.load()
            if not big and len(data) <= LIGHT:
                return data
            profile = im.info.get("icc_profile")
            shown = ImageOps.exif_transpose(im)  # a phone writes the rotation beside the picture
            if shown.has_transparency_data:
                shown = shown.convert("RGBA")
                shown = Image.alpha_composite(Image.new("RGBA", shown.size, "white"), shown)
            if shown.mode != "RGB":
                profile = profile if shown.mode == "RGBA" else None  # it described other colours
                shown = shown.convert("RGB")
            shown.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)  # never enlarges
            out = io.BytesIO()
            shown.save(out, "JPEG", quality=QUALITY, subsampling=0, icc_profile=profile)
    except (OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise ValueError(f"picture not readable: {exc}") from exc
    # Same size in pixels: saving a JPEG again loses a little quality, it has to be worth it.
    return out.getvalue() if big or out.tell() < 0.8 * len(data) else data


def save(data_dir: Path, recipe_id: int, data: bytes, limit: int = MAX_UPLOAD) -> str:
    """R-PHOTO-01, R-PHOTO-04: store a photo, return its file name."""
    if len(data) > limit:
        raise HTTPException(413, "photo too large (3 MB at most)")
    if sniff(data) not in EXTENSIONS:
        raise HTTPException(415, "photo must be JPEG, PNG or WebP")
    try:
        data = lighten(data)
    except ValueError as exc:
        raise HTTPException(415, "photo not readable") from exc
    return _store(data_dir, recipe_id, data)


def _store(data_dir: Path, recipe_id: int, data: bytes) -> str:
    media = sniff(data) or ""
    name = f"{recipe_id}-{secrets.token_hex(8)}.{EXTENSIONS[media]}"
    (folder(data_dir) / name).write_bytes(data)
    return name


def remove(data_dir: Path, name: str) -> None:
    if name and NAME.match(name):
        (data_dir / "photos" / name).unlink(missing_ok=True)


def lighten_stored(data_dir: Path, name: str) -> str | None:
    """R-PHOTO-04: a lighter copy of a stored photo, under a new name (browsers keep the former one). None when there is
    nothing to do. The former file stays: it goes away once the base knows the new name."""
    try:
        data = path_of(data_dir, name).read_bytes()
        lighter = lighten(data)
    except (HTTPException, OSError, ValueError) as exc:  # left as it is
        log.warning("photo_not_lightened", extra={"photo": name, "error": str(exc)})
        return None
    if lighter == data:
        return None
    return _store(data_dir, int(name.split("-")[0]), lighter)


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


def _is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address)
    return (getattr(ip, "ipv4_mapped", None) or ip).is_global  # ::ffff:127.0.0.1 is this machine too


def _addresses(host: str, what: str) -> list[str]:
    """The addresses of a host, every one of them public (no loopback, private, link-local, reserved…)."""
    try:
        found = list(dict.fromkeys(str(info[4][0]).split("%")[0] for info in socket.getaddrinfo(host, None)))
    except OSError:
        found = []
    if not found or not all(_is_public(a) for a in found):
        raise HTTPException(422, f"{what} address must be a public internet address")
    return found


class PublicOnly(httpx.HTTPTransport):
    """R-PHOTO-02: connects to the very address that was checked. Left to httpx, the name would be looked up a second
    time, and could then answer an address of the local network. The site still sees its own name (Host header, set
    by the client) and its certificate is checked against that name."""

    def __init__(self, what: str) -> None:
        super().__init__()
        self.what = what

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        host = request.url.raw_host.decode("ascii").strip("[]")
        failed: httpx.TransportError | None = None
        for address in _addresses(host, self.what):
            try:
                return super().handle_request(
                    httpx.Request(
                        request.method,
                        request.url.copy_with(host=address),
                        headers=request.headers,
                        extensions={**request.extensions, "sni_hostname": host},
                    )
                )
            except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
                failed = exc  # the next address, as a browser does
        raise failed or httpx.ConnectError("no address")


def check_url(url: str, what: str = "picture") -> None:
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise HTTPException(422, f"{what} address must start with http:// or https://")
    _addresses(parts.hostname, what)


def download(url: str) -> tuple[bytes, str]:
    """R-PHOTO-02: the picture at url (redirects checked one by one), with its type."""
    headers = {"User-Agent": "Itadaki"}
    with httpx.Client(transport=PublicOnly("picture"), timeout=15, follow_redirects=False, headers=headers) as client:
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
