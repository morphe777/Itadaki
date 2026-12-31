"""Who may call what. ONE list: every API route is declared read, write or ui (browser session only).

- ui: only a logged-in browser session.
- read: a session, a read token or a write token.
- write: a session or a write token. It covers the content of the app (menus, recipes, products, shopping list), never
  the settings: a token that could change the address of an AI provider would receive its key (R-SEC-01).
A route missing from this list is refused (tested).
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Literal

from fastapi import HTTPException, Request
from sqlalchemy.orm import Session

from itadaki import security

Access = Literal["public", "ui", "read", "write"]

ACCESS: dict[tuple[str, str], Access] = {
    # meta and authentication
    ("GET", "/api/health"): "public",
    ("GET", "/api/openapi.json"): "read",
    ("GET", "/api/meta"): "public",
    ("GET", "/api/extension.zip"): "read",
    ("GET", "/api/auth/state"): "public",
    ("POST", "/api/auth/setup"): "public",
    ("POST", "/api/auth/login"): "public",
    ("POST", "/api/auth/logout"): "ui",
    ("PUT", "/api/auth/password"): "ui",
    ("GET", "/api/auth/sessions"): "ui",
    ("DELETE", "/api/auth/sessions"): "ui",
    ("GET", "/api/secrets"): "ui",
    ("PUT", "/api/secrets"): "ui",
    ("POST", "/api/ai/models"): "ui",
    ("GET", "/api/tokens"): "ui",
    ("POST", "/api/tokens"): "ui",
    ("DELETE", "/api/tokens/{token_id}"): "ui",
    # configuration (Administration)
    ("GET", "/api/config"): "read",
    ("PUT", "/api/config"): "ui",
    ("GET", "/api/prompts/defaults"): "read",
    ("GET", "/api/search"): "read",
    # recipes, components, ideas
    ("GET", "/api/recipes"): "read",
    ("POST", "/api/recipes"): "write",
    ("GET", "/api/recipes/{recipe_id}"): "read",
    ("PUT", "/api/recipes/{recipe_id}"): "write",
    ("DELETE", "/api/recipes/{recipe_id}"): "write",
    ("PUT", "/api/recipes/{recipe_id}/photo"): "write",
    ("GET", "/api/recipes/{recipe_id}/versions"): "read",
    ("GET", "/api/recipes/{recipe_id}/kitchen"): "read",
    ("GET", "/api/weeks/{week_id}/slots/{slot_id}/kitchen"): "read",
    ("PUT", "/api/weeks/{week_id}/slots/{slot_id}/rating"): "write",
    ("GET", "/api/ratings"): "read",
    ("GET", "/api/ratings/pending"): "read",
    ("GET", "/api/push/key"): "ui",
    ("POST", "/api/push/subscriptions"): "ui",
    ("POST", "/api/push/unsubscribe"): "ui",
    ("POST", "/api/push/test"): "ui",
    ("GET", "/api/push/status"): "ui",
    ("POST", "/api/recipes/{recipe_id}/versions"): "write",
    ("POST", "/api/recipes/{recipe_id}/versions/compare"): "read",  # saves nothing
    ("PUT", "/api/recipes/{recipe_id}/versions/{version_id}"): "write",
    ("DELETE", "/api/recipes/{recipe_id}/versions/{version_id}"): "write",
    ("POST", "/api/recipes/{recipe_id}/versions/{version_id}/promote"): "write",
    ("DELETE", "/api/recipes/{recipe_id}/photo"): "write",
    ("GET", "/api/photos/{name}"): "read",
    ("GET", "/api/photo-search"): "ui",
    ("GET", "/api/photo-proxy"): "ui",
    ("GET", "/api/equipment/missing"): "read",
    ("GET", "/api/discoveries"): "read",
    ("POST", "/api/discoveries/run"): "write",
    ("POST", "/api/discoveries/spelling"): "write",  # a paid AI call
    ("POST", "/api/discoveries/run/cancel"): "write",
    ("POST", "/api/discoveries/{recipe_id}/reject"): "write",
    ("GET", "/api/plates"): "read",
    ("PATCH", "/api/plates/{plate_id}"): "write",
    ("DELETE", "/api/plates/{plate_id}"): "write",
    ("PUT", "/api/plates/{plate_id}/photo"): "write",
    ("DELETE", "/api/plates/{plate_id}/photo"): "write",
    ("GET", "/api/components"): "read",
    ("POST", "/api/components"): "write",
    ("POST", "/api/components/starter"): "write",
    ("POST", "/api/components/bulk"): "write",
    ("PUT", "/api/components/{component_id}"): "write",
    ("DELETE", "/api/components/{component_id}"): "write",
    ("GET", "/api/units"): "read",
    ("GET", "/api/tags"): "read",
    ("GET", "/api/tags/alike"): "read",
    ("POST", "/api/tags/merge"): "write",
    ("GET", "/api/ideas"): "read",
    ("POST", "/api/ideas"): "write",
    ("POST", "/api/ideas/photo"): "write",
    ("PUT", "/api/ideas/{idea_id}"): "write",
    ("DELETE", "/api/ideas/{idea_id}"): "write",
    ("POST", "/api/ideas/{idea_id}/recipe"): "write",
    ("POST", "/api/recipes/import"): "write",
    ("POST", "/api/recipes/steps/read"): "read",  # saves nothing
    ("POST", "/api/recipes/steps"): "write",  # saves nothing, but a paid AI call
    ("POST", "/api/recipes/{recipe_id}/review"): "write",  # saves nothing, but a paid AI call
    # products
    ("GET", "/api/products"): "read",
    ("POST", "/api/products"): "write",
    ("GET", "/api/products/find"): "read",
    ("GET", "/api/products/run"): "read",
    ("POST", "/api/products/run/cancel"): "write",
    ("POST", "/api/products/link"): "write",
    ("POST", "/api/products/audit"): "write",
    ("GET", "/api/products/audits"): "read",
    ("POST", "/api/products/review"): "write",
    ("POST", "/api/products/review/decision"): "write",
    ("POST", "/api/products/audits/{audit_id}/decision"): "write",
    ("GET", "/api/products/{product_id}"): "read",
    ("PUT", "/api/products/{product_id}"): "write",
    ("DELETE", "/api/products/{product_id}"): "write",
    ("POST", "/api/products/{product_id}/facts"): "write",
    ("PUT", "/api/products/{product_id}/photo"): "write",
    ("DELETE", "/api/products/{product_id}/photo"): "write",
    ("GET", "/api/products/{product_id}/photo-search"): "ui",
    ("POST", "/api/products/{product_id}/links"): "write",
    ("PUT", "/api/products/{product_id}/offers/{store_id}"): "write",
    ("DELETE", "/api/products/{product_id}/offers/{store_id}"): "write",
    ("POST", "/api/products/{product_id}/offers/{store_id}/find"): "write",
    ("PUT", "/api/products/status"): "write",
    ("GET", "/api/invoices"): "read",
    ("POST", "/api/invoices"): "write",
    ("POST", "/api/invoices/retrievals"): "write",
    ("GET", "/api/invoices/{invoice_id}"): "read",
    ("GET", "/api/analysis"): "read",
    ("GET", "/api/ingredients"): "read",
    ("PUT", "/api/ingredients"): "write",
    ("PUT", "/api/ingredients/home"): "write",
    # weeks
    ("GET", "/api/weeks/current"): "read",
    ("GET", "/api/weeks/by-date/{start}"): "read",
    ("POST", "/api/weeks/by-date/{start}"): "write",
    ("GET", "/api/weeks/{week_id}"): "read",
    ("PATCH", "/api/weeks/{week_id}"): "write",
    ("POST", "/api/weeks/{week_id}/typical"): "write",
    ("POST", "/api/weeks/{week_id}/clear"): "write",
    ("PATCH", "/api/weeks/{week_id}/slots/{slot_id}"): "write",
    ("POST", "/api/weeks/{week_id}/place"): "write",
    ("POST", "/api/weeks/{week_id}/proposals"): "write",
    ("PATCH", "/api/weeks/{week_id}/proposals/{proposal_id}"): "write",
    ("PUT", "/api/weeks/{week_id}/proposals/{proposal_id}/components"): "write",
    ("POST", "/api/weeks/{week_id}/engine"): "write",
    ("POST", "/api/weeks/{week_id}/engine/review"): "write",
    ("POST", "/api/weeks/{week_id}/arrange"): "write",
    ("GET", "/api/weeks/{week_id}/engine/trace"): "read",
    ("POST", "/api/weeks/{week_id}/engine/cancel"): "write",
    ("POST", "/api/weeks/{week_id}/proposals/{proposal_id}/select"): "write",
    ("POST", "/api/weeks/{week_id}/proposals/{proposal_id}/other"): "write",
    ("DELETE", "/api/weeks/{week_id}/proposals"): "write",
    ("GET", "/api/weeks/{week_id}/shopping"): "read",
    ("POST", "/api/weeks/{week_id}/shopping"): "write",
    ("POST", "/api/shopping/next"): "write",
    ("PUT", "/api/weeks/{week_id}/shopping/bought"): "write",
    ("POST", "/api/weeks/{week_id}/shopping/items"): "write",
    ("POST", "/api/weeks/{week_id}/shopping/match"): "read",  # saves nothing
    ("POST", "/api/weeks/{week_id}/shopping/choice"): "write",
    ("PATCH", "/api/weeks/{week_id}/shopping/items/{item_id}"): "write",
    ("PUT", "/api/weeks/{week_id}/shopping/items/{item_id}/stock"): "write",
    ("PUT", "/api/weeks/{week_id}/shopping/restock/{product_id}"): "write",
    ("PUT", "/api/weeks/{week_id}/shopping/products/{product_id}"): "write",
    ("DELETE", "/api/weeks/{week_id}/shopping/items/{item_id}"): "write",
}


def caller_access(request: Request, db: Session) -> set[str]:
    """What the caller may do: {'ui','read','write'} for a session, {'read'} or {'read','write'} for a token."""
    now = datetime.now(UTC)
    cookie = request.cookies.get(security.SESSION_COOKIE)
    if cookie and security.session_valid(db, cookie, now):
        return {"ui", "read", "write"}
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        scope = security.token_scope(db, auth[7:].strip())
        if scope == "write":
            return {"read", "write"}
        if scope == "read":
            return {"read"}
    return set()


def enforce(request: Request, db: Session) -> None:
    route = request.scope.get("route")
    path = getattr(route, "path", "")
    needed = ACCESS.get((request.method, path))
    if needed is None:
        raise HTTPException(403, "route not declared")
    if needed == "public":
        return
    granted = caller_access(request, db)
    if not granted:
        raise HTTPException(401, "authentication required")
    if needed not in granted:
        raise HTTPException(403, "not allowed")
