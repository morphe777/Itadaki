"""Read-only MCP server. Each tool calls the HTTP API with the caller's own bearer token (API first)."""

from __future__ import annotations

import contextvars
import json
from typing import Any

import httpx
from mcp.server import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from mcp_types import ToolAnnotations
from starlette.types import ASGIApp, Receive, Scope, Send

from itadaki import __version__

_token: contextvars.ContextVar[str] = contextvars.ContextVar("itadaki_mcp_token", default="")
READ_ONLY = ToolAnnotations(readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False)

INSTRUCTIONS = (
    "Itadaki manages a family's weekly menus and shopping lists. Read-only tools: search recipes, read a "
    "recipe, read the menu of a week, read the shopping list of a week. Weeks are identified by any date "
    "inside them (YYYY-MM-DD). Quantities of a recipe are for its base_servings."
)


class McpGate:
    """Refuses any MCP call without a bearer token. The API then checks the token's rights on each call."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            headers = dict(scope.get("headers", []))
            auth = headers.get(b"authorization", b"").decode()
            if not auth.lower().startswith("bearer ") or not auth[7:].strip():
                body = b'{"error":"authentication required"}'
                await send(
                    {
                        "type": "http.response.start",
                        "status": 401,
                        "headers": [(b"content-type", b"application/json"), (b"www-authenticate", b"Bearer")],
                    }
                )
                await send({"type": "http.response.body", "body": body})
                return
            _token.set(auth[7:].strip())
        await self.app(scope, receive, send)


def build_mcp(api_app: ASGIApp) -> MCPServer:
    mcp = MCPServer(name="itadaki", title="Itadaki", version=__version__, instructions=INSTRUCTIONS)

    async def call(path: str, params: dict[str, str] | None = None) -> Any:
        transport = httpx.ASGITransport(app=api_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://itadaki.local") as client:
            r = await client.get(path, params=params, headers={"authorization": f"Bearer {_token.get()}"})
        if r.status_code >= 400:
            raise ValueError(f"API error {r.status_code}: {r.text[:300]}")
        return r.json()

    async def week(date: str) -> dict[str, Any] | None:
        data: dict[str, Any] | None = await call(f"/api/weeks/by-date/{date}")
        return data

    async def search_recipes(query: str = "", status: str = "", tag: str = "") -> str:
        """Search recipes by words (name, tags, ingredients). status: validated | to_test | failed."""
        rows = await call("/api/recipes", {"q": query, "status": status, "tag": tag})
        return json.dumps(
            [{"id": r["id"], "name": r["name"], "status": r["status"], "tags": r["tags"]} for r in rows],
            ensure_ascii=False,
        )

    async def get_recipe(recipe_id: int) -> str:
        """Full recipe: ingredients with quantities for base_servings, steps, tags, equipment, status, notes."""
        return json.dumps(await call(f"/api/recipes/{recipe_id}"), ensure_ascii=False, default=str)

    async def get_week_menu(date: str) -> str:
        """Menu of the week containing this date: each slot (day, lunch or dinner, guests) with its dish."""
        data = await week(date)
        if data is None:
            return json.dumps({"week": None, "message": "no menu for this week"})
        dishes = {p["id"]: p["label"] for p in data["proposals"]}
        slots = [
            {
                "day": s["day"],
                "meal": s["meal"],
                "covered": s["covered"],
                "guests": s["guests"],
                "leftovers_for": s["leftovers"],
                "event": s["event"],
                "dish": s["fixed"] or dishes.get(s["proposal_id"]) or s["off_track"] or None,
            }
            for s in data["slots"]
        ]
        return json.dumps({"start_date": data["start_date"], "slots": slots}, ensure_ascii=False, default=str)

    async def get_shopping_list(date: str) -> str:
        """Shopping list of the week containing this date, with quantities, units and shopping categories."""
        data = await week(date)
        if data is None:
            return json.dumps({"week": None, "message": "no list for this week"})
        lst = await call(f"/api/weeks/{data['id']}/shopping")
        return json.dumps(lst, ensure_ascii=False, default=str)

    for fn in (search_recipes, get_recipe, get_week_menu, get_shopping_list):
        mcp.add_tool(fn, name=fn.__name__, description=fn.__doc__, annotations=READ_ONLY)
    return mcp


def mcp_asgi(mcp: MCPServer) -> ASGIApp:
    app: ASGIApp = mcp.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=True,
        json_response=True,
        # Bearer auth is required on every call, which already blocks DNS rebinding from a browser.
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )
    return McpGate(app)
