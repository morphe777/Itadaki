import json

from tests.conftest import seed

HEADERS = {"accept": "application/json, text/event-stream", "content-type": "application/json"}


def rpc(client, token, method, params=None):
    body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
    return client.post("/mcp", json=body, headers={**HEADERS, "authorization": f"Bearer {token}"})


def test_mcp_requires_a_token(client):
    assert client.post("/mcp", json={}, headers=HEADERS).status_code == 401


def test_mcp_read_tools_go_through_the_api(client):
    ids = seed(client)
    token = client.post("/api/tokens", json={"name": "agent", "scope": "read"}).json()["token"]
    init = rpc(
        client,
        token,
        "initialize",
        {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}},
    )
    assert init.status_code == 200, init.text
    tools = rpc(client, token, "tools/list").json()["result"]["tools"]
    assert {t["name"] for t in tools} == {
        "search_recipes",
        "get_recipe",
        "get_week_menu",
        "get_shopping_list",
        "list_components",
        "list_ideas",
        "add_recipe",
        "update_recipe",
        "add_component",
        "update_component",
        "add_idea",
        "update_idea",
    }
    res = rpc(client, token, "tools/call", {"name": "search_recipes", "arguments": {"query": "curry"}}).json()
    assert json.loads(res["result"]["content"][0]["text"])[0]["id"] == ids["Curry test"]
    res = rpc(client, token, "tools/call", {"name": "get_week_menu", "arguments": {"date": "2026-12-22"}}).json()
    assert json.loads(res["result"]["content"][0]["text"])["week"] is None
    client.post("/api/weeks/by-date/2026-12-22")
    res = rpc(client, token, "tools/call", {"name": "get_week_menu", "arguments": {"date": "2026-12-23"}}).json()
    assert len(json.loads(res["result"]["content"][0]["text"])["slots"]) == 14


def test_mcp_with_bad_token_gets_api_error(client):
    res = rpc(client, "nope", "tools/call", {"name": "search_recipes", "arguments": {}})
    assert res.json()["result"]["isError"] is True


def call(client, token, name, arguments):
    res = rpc(client, token, "tools/call", {"name": name, "arguments": arguments}).json()["result"]
    return res, (None if res.get("isError") else json.loads(res["content"][0]["text"]))


def token_of(client, scope):
    return client.post("/api/tokens", json={"name": scope, "scope": scope}).json()["token"]


def test_R_MCP_01_no_tool_deletes_and_only_update_tools_are_destructive(client):
    tools = rpc(client, token_of(client, "read"), "tools/list").json()["result"]["tools"]
    assert not [t for t in tools if any(w in t["name"] for w in ("delete", "remove"))]
    destructive = {t["name"] for t in tools if t["annotations"]["destructiveHint"]}
    assert destructive == {"update_recipe", "update_component", "update_idea"}


def test_R_MCP_01_an_ai_adds_and_corrects_components(client):
    token = token_of(client, "write")
    comp = {"name": "Poulet rôti", "category": "protein", "ingredients": [{"name": "poulet", "unit": "g"}]}
    _, added = call(client, token, "add_component", {"component": comp})
    assert added["id"] and added["ingredients"][0]["name"] == "poulet"
    _, rows = call(client, token, "list_components", {})
    full = next(c for c in rows if c["id"] == added["id"])
    fields = ("name", "category", "preparation", "tags", "equipment", "ingredients", "minutes", "year_round")
    body = {k: full[k] for k in fields}
    body["ingredients"] = [{**i, "quantity_per_person": 150} for i in body["ingredients"]]
    _, fixed = call(client, token, "update_component", {"component_id": added["id"], "component": body})
    assert fixed["ingredients"][0]["quantity_per_person"] == 150
    assert client.get("/api/components").json()[0]["ingredients"][0]["quantity_per_person"] == 150


def test_R_MCP_01_an_update_must_send_the_whole_item(client):
    """Edge case: an update with only the name would wipe the ingredients, so the tool refuses it."""
    token = token_of(client, "write")
    _, added = call(client, token, "add_component", {"component": {"name": "Riz", "category": "starch"}})
    res, _ = call(client, token, "update_component", {"component_id": added["id"], "component": {"name": "Riz"}})
    assert res["isError"] is True
    assert client.get("/api/components").json()[0]["name"] == "Riz"


def test_R_MCP_01_an_ai_adds_and_corrects_recipes_and_ideas(client):
    token = token_of(client, "write")
    _, recipe = call(client, token, "add_recipe", {"recipe": {"name": "Tarte", "steps": ["Cuire"]}})
    assert recipe["status"] == "to_test"
    _, full = call(client, token, "get_recipe", {"recipe_id": recipe["id"]})
    body = {k: full[k] for k in RECIPE_FIELDS}
    body["name"] = "Tarte aux poireaux"
    _, fixed = call(client, token, "update_recipe", {"recipe_id": recipe["id"], "recipe": body})
    assert fixed["name"] == "Tarte aux poireaux" and fixed["steps"] == ["Cuire"]
    _, idea = call(client, token, "add_idea", {"name": "Tajine"})
    _, idea2 = call(client, token, "update_idea", {"idea_id": idea["id"], "name": "Tajine de légumes", "note": "hiver"})
    assert idea2 == {"id": idea["id"], "name": "Tajine de légumes", "note": "hiver", "recipe_id": None}
    _, ideas = call(client, token, "list_ideas", {})
    assert [i["name"] for i in ideas] == ["Tajine de légumes"]


def test_R_MCP_01_a_read_token_cannot_write(client):
    token = token_of(client, "read")
    res, _ = call(client, token, "add_idea", {"name": "Tajine"})
    assert res["isError"] is True and "403" in res["content"][0]["text"]
    res, _ = call(client, token, "add_component", {"component": {"name": "Riz", "category": "starch"}})
    assert res["isError"] is True
    assert client.get("/api/ideas").json() == [] and client.get("/api/components").json() == []


RECIPE_FIELDS = (
    "name",
    "base_servings",
    "ingredients",
    "steps",
    "tags",
    "equipment",
    "status",
    "notes",
    "source_url",
    "country",
    "prep_minutes",
    "cook_minutes",
    "effort",
    "original_name",
    "main_starch",
    "main_protein",
)
