"""R-HTTP-01: what every HTTP call goes through: the size of what is received, the headers of what is sent."""

from __future__ import annotations

import base64
import hashlib
import re
from pathlib import Path

from fastapi import HTTPException
from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from itadaki import photos, products

INLINE_SCRIPT = re.compile(r"<script>(.*?)</script>", re.DOTALL)


def content_policy(web_dir: Path | None) -> str:
    """What the pages may load: the app itself, and pictures from anywhere (products, picture search). The one script
    written inside the page (day or night before the first paint) is known by its hash."""
    page = web_dir / "index.html" if web_dir else None
    scripts = INLINE_SCRIPT.findall(page.read_text(encoding="utf-8")) if page and page.is_file() else []
    hashes = [base64.b64encode(hashlib.sha256(s.encode()).digest()).decode() for s in scripts]
    return "; ".join(
        [
            "default-src 'self'",
            " ".join(["script-src 'self'", *(f"'sha256-{h}'" for h in hashes)]),
            "style-src 'self' 'unsafe-inline'",  # the windows and menus place themselves with styles
            "img-src 'self' data: blob: https: http:",
            "font-src 'self' data:",
            "object-src 'none'",
            "base-uri 'none'",
            "form-action 'self'",
            "frame-ancestors 'none'",
        ]
    )


def limit_of(path: str) -> tuple[int, str]:
    if path.endswith("/photo"):
        return photos.MAX_UPLOAD, "photo too large (3 MB at most)"
    return products.MAX_INVOICE, "file too large (5 MB at most)"


class HttpGuard:
    """Refuses a body that is too big while it arrives: FastAPI reads it whole before it checks the access."""

    def __init__(self, app: ASGIApp, web_dir: Path | None) -> None:
        self.app = app
        self.headers = {
            "Content-Security-Policy": content_policy(web_dir),
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "same-origin",
        }

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        limit, refusal = limit_of(scope["path"])
        size = 0

        async def counted() -> Message:
            nonlocal size
            message = await receive()
            size += len(message.get("body", b""))
            if size > limit:
                raise HTTPException(413, refusal)
            return message

        async def dressed(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update(self.headers)
            await send(message)

        told = Headers(scope=scope).get("content-length", "")
        if told.isdigit() and int(told) > limit:
            await JSONResponse({"detail": refusal}, 413)(scope, receive, dressed)
            return
        await self.app(scope, counted, dressed)
