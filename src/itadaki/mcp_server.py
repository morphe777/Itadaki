"""MCP server. Each tool calls the HTTP API with the caller's own bearer token (API first): the API checks the
token's rights, so writing needs a « write » token. No tool deletes anything."""

from __future__ import annotations

import contextvars
import json
from collections.abc import Callable
from datetime import datetime
from typing import Any

import httpx
from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from mcp_types import ToolAnnotations
from pydantic import BaseModel, Field, create_model
from starlette.types import ASGIApp, Receive, Scope, Send

from itadaki import __version__
from itadaki.api.routes import ComponentIn, ComponentUpdate, IdeaIn, RecipeIn, RecipeUpdate

_token: contextvars.ContextVar[str] = contextvars.ContextVar("itadaki_mcp_token", default="")
READ_ONLY = ToolAnnotations(readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False)
ADD = ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=False, openWorldHint=False)
# An update replaces the whole item: what is left out is lost, hence destructive.
REPLACE = ToolAnnotations(readOnlyHint=False, destructiveHint=True, idempotentHint=True, openWorldHint=False)


def _full(model: type[BaseModel]) -> type[BaseModel]:
    """The same fields as the API body, all required: an update must send the whole item, read just before."""
    fields: Any = {n: (f.annotation, Field(..., description=f.description)) for n, f in model.model_fields.items()}
    fields["updated_at"] = (datetime, fields["updated_at"][1])  # R-MCP-02: always checked for an AI
    return create_model(f"{model.__name__}Full", **fields)


RecipeFull = _full(RecipeUpdate)
ComponentFull = _full(ComponentUpdate)

INSTRUCTIONS = (
    "Itadaki manages a family's weekly menus and shopping lists. Read: recipes, plate components, dish ideas, "
    "the menu and the shopping list of a week. Write (needs a « write » token): add or update recipes, plate "
    "components and dish ideas; nothing can be deleted. An update replaces the whole item: read it first, then "
    "send every field back, changed or not, with the updated_at you read; if the item changed since, the update is "
    "refused and gives it back as it is now. "
    "Recipe or component? A recipe is a whole dish, eaten alone, its side included (a colombo with its rice, a "
    "lasagna). A component is one part of a plate, made apart and swapped for another, even when it takes work "
    "(homemade nuggets, a vegetable tian). Status of a recipe: its last rating (again, improve, failed = "
    "never again), or discovery while nobody rated it. Weeks are identified by any date inside them (YYYY-MM-DD). "
    "Quantities of a recipe are for its base_servings, those of a component are per person."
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

    async def call(path: str, params: dict[str, str] | None = None, method: str = "GET", body: Any = None) -> Any:
        transport = httpx.ASGITransport(app=api_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://itadaki.local") as client:
            r = await client.request(
                method, path, params=params, json=body, headers={"authorization": f"Bearer {_token.get()}"}
            )
        if r.status_code >= 400:
            # ToolError: the reason of the API reaches the AI (a refused right, a wrong field…).
            raise ToolError(f"API error {r.status_code}: {r.text if r.status_code == 409 else r.text[:300]}")
        return r.json()

    async def week(date: str) -> dict[str, Any] | None:
        data: dict[str, Any] | None = await call(f"/api/weeks/by-date/{date}")
        return data

    async def search_recipes(query: str = "", status: str = "", tag: str = "") -> str:
        """Search recipes by words (name, tags, ingredients). status: again (to make again) | improve |
        discovery (never rated) | failed (never proposed again)."""
        rows = await call("/api/recipes", {"q": query, "status": status, "tag": tag})
        return json.dumps(
            [{"id": r["id"], "name": r["name"], "status": r["status"], "tags": r["tags"]} for r in rows],
            ensure_ascii=False,
        )

    async def get_recipe(recipe_id: int) -> str:
        """Full recipe: ingredients with quantities for base_servings, steps, tags, equipment, status, notes."""
        return json.dumps(await call(f"/api/recipes/{recipe_id}"), ensure_ascii=False, default=str)

    async def get_week_menu(date: str) -> str:
        """Menu of the week containing this date: each slot (day, lunch or dinner, guests) with its dish. taken_to_work:
        people who take this lunch away, cooked with the dinner of the day before."""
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
                "leftovers_for": s["leftovers_for"],
                "taken_to_work": s["lunchboxes"],
                "event": s["event"],
                "dish": s["fixed"] or dishes.get(s["proposal_id"]) or s["off_track"] or None,
            }
            for s in data["slots"]
        ]
        return json.dumps({"start_date": data["start_date"], "slots": slots}, ensure_ascii=False, default=str)

    async def get_shopping_list(date: str) -> str:
        """Shopping list of the week containing this date, with quantities, units and shopping categories. In
        products.lines, a line whose stock.state is « home » is still at home: not to be bought. bought: already
        bought, or received with the order."""
        data = await week(date)
        if data is None:
            return json.dumps({"week": None, "message": "no list for this week"})
        lst = await call(f"/api/weeks/{data['id']}/shopping")
        return json.dumps(lst, ensure_ascii=False, default=str)

    def dumps(data: Any) -> str:
        return json.dumps(data, ensure_ascii=False, default=str)

    async def add_recipe(recipe: RecipeIn) -> str:
        """Add a recipe: a whole dish eaten alone, its side included (a colombo with its rice). One part of a plate
        (nuggets, a tian) is a component: add_component. Status discovery by default: nobody rated it yet. Equipment
        must be among the appliances of the house. side_missing = true in the answer: neither starch nor vegetable,
        so the side was probably forgotten, or it is a component."""
        return dumps(await call("/api/recipes", method="POST", body=recipe.model_dump()))

    async def update_recipe(recipe_id: int, recipe: RecipeFull) -> str:  # type: ignore[valid-type]
        """Replace a whole recipe: read it with get_recipe first, then send every field back, changed or not, with its
        updated_at. Refused, with the current recipe, when it changed since."""
        return dumps(await call(f"/api/recipes/{recipe_id}", method="PUT", body=recipe.model_dump(mode="json")))  # type: ignore[attr-defined]

    async def list_components() -> str:
        """Plate components (protein, starch, vegetable, sauce) with their ingredients per person."""
        return dumps(await call("/api/components"))

    async def add_component(component: ComponentIn) -> str:
        """Add a plate component: a protein, a starch, a vegetable or a sauce made apart and swapped for another, even
        when it takes work (homemade nuggets). A dish eaten alone is a recipe: add_recipe. Quantities are per
        person; equipment must be among the appliances of the house."""
        return dumps(await call("/api/components", method="POST", body=component.model_dump()))

    async def update_component(component_id: int, component: ComponentFull) -> str:  # type: ignore[valid-type]
        """Replace a whole component: read it with list_components first, then send every field back, with its
        updated_at. Refused, with the current component, when it changed since."""
        body = component.model_dump(mode="json")  # type: ignore[attr-defined]
        return dumps(await call(f"/api/components/{component_id}", method="PUT", body=body))

    async def list_ideas() -> str:
        """Dish ideas: a name and a note; photo_url when it has a photo; recipe_id once the idea became a recipe."""
        return dumps(await call("/api/ideas"))

    async def add_idea(name: str, note: str = "") -> str:
        """Add a dish idea: a name only (« Tajine de légumes »), with an optional note."""
        return dumps(await call("/api/ideas", method="POST", body=IdeaIn(name=name, note=note).model_dump()))

    async def update_idea(idea_id: int, name: str, note: str, updated_at: str) -> str:
        """Replace the name and the note of a dish idea. updated_at: as read with list_ideas; refused, with the current
        idea, when it changed since."""
        body = {"name": name, "note": note, "updated_at": updated_at}
        return dumps(await call(f"/api/ideas/{idea_id}", method="PUT", body=body))

    tools: list[tuple[Callable[..., Any], ToolAnnotations]] = [
        *((fn, READ_ONLY) for fn in (search_recipes, get_recipe, get_week_menu, get_shopping_list)),
        *((fn, READ_ONLY) for fn in (list_components, list_ideas)),
        *((fn, ADD) for fn in (add_recipe, add_component, add_idea)),
        *((fn, REPLACE) for fn in (update_recipe, update_component, update_idea)),
    ]
    for fn, hints in tools:
        mcp.add_tool(fn, name=fn.__name__, description=fn.__doc__, annotations=hints)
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
