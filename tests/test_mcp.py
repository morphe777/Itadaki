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
    assert {t["name"] for t in tools} == {"search_recipes", "get_recipe", "get_week_menu", "get_shopping_list"}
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
