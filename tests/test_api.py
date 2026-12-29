import time

from itadaki.api.access import ACCESS
from tests.conftest import PASSWORD, seed, stock


def test_every_api_route_is_declared_in_the_access_list(app):
    paths = app.openapi()["paths"]
    routes = {(m.upper(), p) for p, ops in paths.items() for m in ops}
    assert routes == set(ACCESS)


def test_first_launch_requires_the_one_time_code(anon, app):
    assert anon.get("/api/auth/state").json() == {"has_password": False, "logged_in": False}
    assert anon.post("/api/auth/setup", json={"code": "WRONG", "password": PASSWORD}).status_code == 403
    code = app.state.setup_code.value  # a wrong code burns the old one: a new one is in the logs
    assert anon.post("/api/auth/setup", json={"code": code, "password": PASSWORD}).status_code == 200
    assert anon.get("/api/auth/state").json()["logged_in"] is True
    assert anon.post("/api/auth/setup", json={"code": code, "password": PASSWORD}).status_code == 409


def test_login_logout(client):
    client.post("/api/auth/logout")
    assert client.get("/api/config").status_code == 401
    assert client.post("/api/auth/login", json={"password": "nope"}).status_code == 401
    assert client.post("/api/auth/login", json={"password": PASSWORD}).status_code == 200
    assert client.get("/api/config").status_code == 200


def test_meta_shows_version_only_when_logged_in(client):
    m = client.get("/api/meta").json()
    assert m["commit"] == "abc1234" and "version" in m
    client.post("/api/auth/logout")
    assert "version" not in client.get("/api/meta").json()


def test_tokens_read_and_write_rights(client):
    read = client.post("/api/tokens", json={"name": "agent", "scope": "read"}).json()["token"]
    write = client.post("/api/tokens", json={"name": "bot", "scope": "write"}).json()["token"]
    client.post("/api/auth/logout")
    h_read = {"authorization": f"Bearer {read}"}
    h_write = {"authorization": f"Bearer {write}"}
    assert client.get("/api/recipes", headers=h_read).status_code == 200
    assert client.post("/api/recipes", json={"name": "X"}, headers=h_read).status_code == 403
    assert client.post("/api/recipes", json={"name": "X"}, headers=h_write).status_code == 200
    assert client.get("/api/tokens", headers=h_write).status_code == 403  # ui only
    assert client.get("/api/recipes", headers={"authorization": "Bearer nope"}).status_code == 401


def test_failed_call_writes_nothing(client):
    # One API call = one transaction: a 422 after a change leaves the database untouched.
    r = client.post("/api/recipes", json={"name": "A"}).json()
    bad = client.put(f"/api/recipes/{r['id']}", json={"name": "B", "status": "nope"})
    assert bad.status_code == 422
    assert client.get(f"/api/recipes/{r['id']}").json()["name"] == "A"


def test_recipe_search(client):
    seed(client)
    names = [r["name"] for r in client.get("/api/recipes", params={"q": "coco"}).json()]
    assert names == ["Curry test"]
    assert [r["name"] for r in client.get("/api/recipes", params={"status": "failed"}).json()] == ["Gratin raté"]


def run_engine(client, wid, **body):
    """Start the engine and wait for the background run to finish."""
    import time

    r = client.post(f"/api/weeks/{wid}/engine", json=body)
    assert r.status_code == 200, r.text
    for _ in range(200):
        week = client.get(f"/api/weeks/{wid}").json()
        if week["last_run"]["status"] != "running":
            return week
        time.sleep(0.02)
    raise AssertionError("engine still running")


def configure(client, **kw):
    cfg = client.get("/api/config").json()
    cfg.update(kw)
    r = client.put("/api/config", json=cfg)
    assert r.status_code == 200, r.text
    return r.json()


def open_week(client):
    start = client.get("/api/weeks/current").json()["start_date"]
    assert start == "2026-12-22"
    assert client.get(f"/api/weeks/by-date/{start}").json() is None  # a GET never creates the week
    return client.post(f"/api/weeks/by-date/{start}").json()


def test_week_is_prefilled_from_typical_week_and_resumed(client):
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        if s["key"] == "wed-lunch":
            s["fixed"] = "Raviolis"
        if s["key"] in ("thu-lunch", "fri-lunch"):
            s["covered"] = False
    configure(
        client, typical_week=cfg["typical_week"], people=[{"name": "A"}, {"name": "B", "presence": ["fri-dinner"]}]
    )
    week = open_week(client)
    assert week["counter"] == {"covered": 12, "fixed": 1, "to_find": 11, "placed": 0, "kept": 0}
    fri = next(s for s in week["slots"] if s["day"] == "2026-12-25" and s["meal"] == "dinner")
    assert fri["guests"] == 2
    client.patch(f"/api/weeks/{week['id']}/slots/{fri['id']}", json={"guests": 6, "event": "Amis"})
    again = client.post("/api/weeks/by-date/2026-12-24").json()  # any date of the week resumes it
    assert again["id"] == week["id"]
    assert next(s for s in again["slots"] if s["id"] == fri["id"])["guests"] == 6


def test_R_WEEK_04_load_typical_week_keeps_placed_dishes(client):
    ids = seed(client)
    wid = open_week(client)["id"]  # opened before any configuration: 14 covered slots
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids["Hachis test"]}).json()
    tue, wed = w["slots"][0], w["slots"][1]  # Tuesday dinner, Wednesday lunch
    client.patch(f"/api/weeks/{wid}/slots/{tue['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids["Curry test"]}).json()
    client.patch(f"/api/weeks/{wid}/slots/{wed['id']}", json={"proposal_id": w["proposals"][1]["id"]})
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        s["covered"] = s["key"] in ("tue-dinner", "wed-dinner")
        s["fixed"] = ""
    configure(client, typical_week=cfg["typical_week"], people=[{"name": "A"}])
    w = client.post(f"/api/weeks/{wid}/typical").json()
    assert w["counter"] == {"covered": 2, "fixed": 0, "to_find": 2, "placed": 1, "kept": 2}
    assert w["slots"][0]["proposal_id"] is not None and w["slots"][0]["guests"] == 1
    assert w["slots"][1]["proposal_id"] is None


def test_engine_run_then_keep_reject_place_and_shopping(client, box):
    ids = seed(client)
    stock(client, 2)
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        s["covered"] = s["key"] in ("tue-dinner", "wed-dinner", "thu-dinner")
    configure(client, typical_week=cfg["typical_week"], people=[{"name": "A"}, {"name": "B"}], new_per_week=1)
    week = open_week(client)
    wid = week["id"]
    assert week["counter"]["to_find"] == 3

    week = run_engine(client, wid)
    assert week["last_run"]["status"] == "done"
    main = week["proposals"]
    assert len(main) == 3
    assert ids["Gratin raté"] not in [p["recipe_id"] for p in week["proposals"]]
    new = next(p for p in main if p["source"] == "new")
    assert new["recipe_status"] == "discovery"

    # reject one, relaunch for the missing place: rejected stays, unkept proposals are replaced
    keep = [p for p in main if p["id"] != new["id"]]
    for p in keep:
        # R-MENU-08: only a dish on a meal takes it: kept as the page does, « Select » places it (R-PLACE-04)
        assert client.post(f"/api/weeks/{wid}/proposals/{p['id']}/select").json()["placed"] is True
    client.patch(f"/api/weeks/{wid}/proposals/{new['id']}", json={"status": "rejected"})
    week = run_engine(client, wid)
    chef = [p for t, p in box.llm.calls if t == "chef"][-1]
    assert chef["dishes"] and new["label"] not in [d["name"] for d in chef["dishes"]]  # never offered again
    assert new["label"] not in [d["name"] for d in client.get("/api/discoveries").json()["items"]]  # R-DISC-02
    proposed = [p for p in week["proposals"] if p["status"] == "proposed"]
    assert len(proposed) == 1

    # place the dishes: a dish placed is kept, one dish per slot
    slots = [s for s in week["slots"] if s["covered"]]
    placed = [*keep, proposed[0]]
    for slot, p in zip(slots, placed):
        week = client.patch(f"/api/weeks/{wid}/slots/{slot['id']}", json={"proposal_id": p["id"]}).json()
    assert week["counter"]["placed"] == 3
    moved = client.patch(f"/api/weeks/{wid}/slots/{slots[1]['id']}", json={"proposal_id": placed[0]["id"]}).json()
    # R-PLACE-03 (changed at Mehdi's request): moved onto a filled meal, the two dishes swap meals
    assert next(s for s in moved["slots"] if s["id"] == slots[0]["id"])["proposal_id"] == placed[1]["id"]

    # shopping list: off-track meal ignored, notepad kept, categories learned
    client.patch(f"/api/weeks/{wid}/slots/{slots[0]['id']}", json={"off_track": "Restaurant"})
    client.post(f"/api/weeks/{wid}/shopping/items", json={"name": "Piles"})
    lst = client.post(f"/api/weeks/{wid}/shopping").json()
    names = [i["name"] for i in lst["items"]]
    assert "Piles" in names
    item = lst["items"][0]
    client.patch(f"/api/weeks/{wid}/shopping/items/{item['id']}", json={"category": "Épicerie"})
    lst = client.post(f"/api/weeks/{wid}/shopping").json()
    assert next(i for i in lst["items"] if i["name"] == item["name"])["category"] == "Épicerie"


def test_shopping_scales_quantities_to_guests(client):
    ids = seed(client)
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        s["covered"] = s["key"] in ("tue-dinner", "wed-dinner")
    configure(client, typical_week=cfg["typical_week"], people=[{"name": "A"}, {"name": "B"}])
    week = open_week(client)
    wid = week["id"]
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids["Hachis test"]}).json()
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids["Pâtes test"]}).json()
    slots = [s for s in w["slots"] if s["covered"]]
    client.patch(f"/api/weeks/{wid}/slots/{slots[0]['id']}", json={"proposal_id": w["proposals"][0]["id"], "guests": 2})
    client.patch(f"/api/weeks/{wid}/slots/{slots[1]['id']}", json={"proposal_id": w["proposals"][1]["id"], "guests": 6})
    items = {i["name"]: i for i in client.post(f"/api/weeks/{wid}/shopping").json()["items"]}
    # Hachis (4 p.) for 2: 500 g potatoes, 250 g beef, 10 cl milk. Pâtes (4 p.) for 6: 750 g, 75 cl milk
    assert (items["Pomme de terre"]["quantity"], items["Pomme de terre"]["unit"]) == (500, "g")
    assert (items["Boeuf haché"]["quantity"], items["Boeuf haché"]["unit"]) == (250, "g")
    assert (items["Lait"]["quantity"], items["Lait"]["unit"]) == (85, "cl")
    assert (items["Pâtes"]["quantity"], items["Pâtes"]["unit"]) == (750, "g")


def test_habits_and_consumables_checked_for_the_week(client):
    configure(
        client, habits=[{"name": "Compote", "category": "Dessert"}], consumables=[{"name": "PQ", "category": "Hygiène"}]
    )
    week = open_week(client)
    client.patch(f"/api/weeks/{week['id']}", json={"checked_habits": ["PQ"]})
    items = client.post(f"/api/weeks/{week['id']}/shopping").json()["items"]
    assert [(i["name"], i["origin"], i["category"]) for i in items] == [("PQ", "consumable", "Hygiène")]


def test_regenerate_one_meal_with_an_instruction(client, box):
    seed(client)
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        s["covered"] = s["key"] == "tue-dinner"
    configure(client, typical_week=cfg["typical_week"], new_per_week=0)
    wid = open_week(client)["id"]
    p = run_engine(client, wid)["proposals"][0]
    run_engine(client, wid, replace_proposal_id=p["id"], instruction="plus gourmand")
    chef = [x for t, x in box.llm.calls if t == "chef"][-1]
    assert chef["instruction"] == "plus gourmand" and len(chef["meals"]) == 1
    assert p["label"] not in [d["name"] for d in chef["dishes"]]
    statuses = {x["id"]: x["status"] for x in client.get(f"/api/weeks/{wid}").json()["proposals"]}
    assert statuses[p["id"]] == "rejected"


def test_engine_with_nothing_to_find_is_refused(client):
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        s["covered"] = False
    configure(client, typical_week=cfg["typical_week"])
    wid = open_week(client)["id"]
    assert client.post(f"/api/weeks/{wid}/engine", json={}).status_code == 409


def test_R_ENG_02_progress_is_shown_while_the_engine_runs(client, box):
    import threading

    from itadaki.engine.fake import FakeLLM

    release = threading.Event()
    reached = threading.Event()

    class Waiting(FakeLLM):
        def structured(self, *, task, **kw):
            if task == "chef":
                reached.set()
                release.wait(5)
            return super().structured(task=task, **kw)

    seed(client)
    configure(client, max_iterations=2)
    box.llm = Waiting()
    wid = open_week(client)["id"]
    assert client.post(f"/api/weeks/{wid}/engine", json={}).status_code == 200
    assert reached.wait(5)
    run = client.get(f"/api/weeks/{wid}").json()["last_run"]
    assert run["status"] == "running"
    assert (run["step"], run["turn"], run["max_turns"]) == ("compose", 1, 2)
    assert run["step_started_at"] is not None
    release.set()
    for _ in range(100):
        run = client.get(f"/api/weeks/{wid}").json()["last_run"]
        if run["status"] != "running":
            break
        time.sleep(0.05)
    assert run["status"] == "done" and run["step"] == "save"


def test_engine_failure_is_recorded(client, box):
    class Broken:
        def structured(self, **kw):
            raise RuntimeError("API down")

    seed(client)
    box.llm = Broken()
    wid = open_week(client)["id"]
    run = run_engine(client, wid)["last_run"]
    assert run["status"] == "failed" and "API down" in run["error"]
    assert client.post(f"/api/weeks/{wid}/engine", json={}).status_code == 200  # can be relaunched


def test_idea_to_recipe(client):
    idea = client.post("/api/ideas", json={"name": "Tajine de légumes"}).json()
    r = client.post(f"/api/ideas/{idea['id']}/recipe").json()
    assert r["name"] == "Tajine de légumes" and r["status"] == "discovery" and r["origin"] == "ai"
    assert client.post(f"/api/ideas/{idea['id']}/recipe").status_code == 409


def test_components_validation(client):
    ok = client.post(
        "/api/components",
        json={
            "name": "Riz",
            "category": "starch",
            "ingredients": [{"name": "Riz", "quantity_per_person": 80, "unit": "g"}],
        },
    )
    assert ok.status_code == 200
    assert client.post("/api/components", json={"name": "X", "category": "dessert"}).status_code == 422


def test_R_PROP_01_a_selected_discovery_stays_a_discovery_until_its_meal_is_rated(client):
    seed(client)
    stock(client, 3)
    wid = open_week(client)["id"]
    count = lambda: len(client.get("/api/recipes").json())  # noqa: E731
    before = count()
    week = run_engine(client, wid)
    new = [p for p in week["proposals"] if p["source"] == "new"]
    # two at most, more here: the known dishes are not enough for fourteen meals (R-MENU-02)
    assert len(new) >= 2 and all(p["recipe_id"] and p["recipe_status"] == "discovery" for p in new)
    week = client.post(f"/api/weeks/{wid}/proposals/{new[1]['id']}/select").json()
    assert next(p for p in week["proposals"] if p["id"] == new[1]["id"])["recipe_status"] == "discovery"
    # its ingredients are on the list all the same
    items = client.post(f"/api/weeks/{wid}/shopping").json()["items"]
    assert any(new[1]["label"] in i["detail"] for i in items)
    # taken off the menu: still a discovery, to propose again
    client.patch(f"/api/weeks/{wid}/proposals/{new[1]['id']}", json={"status": "rejected"})
    assert client.get(f"/api/recipes/{new[1]['recipe_id']}").json()["status"] == "discovery"
    assert count() == before  # nothing was created


def test_R_SEC_01_api_keys_set_in_administration_are_never_returned(client):
    # Default config: one AI provider (Anthropic), no search provider.
    assert client.get("/api/secrets").json() == {"ai:anthropic": {"set": False, "hint": ""}}
    cfg = client.get("/api/config").json()
    cfg["search_providers"] = [{"id": "tavily", "kind": "tavily", "name": "Tavily"}]
    configure(client, search_providers=cfg["search_providers"])
    r = client.put("/api/secrets", json={"ai:anthropic": "sk-ant-invented-key-1234", "search:tavily": None})
    assert r.json() == {
        "ai:anthropic": {"set": True, "hint": "…1234"},
        "search:tavily": {"set": False, "hint": ""},
    }
    assert "invented" not in client.get("/api/secrets").text
    assert "invented" not in client.get("/api/config").text
    # None keeps the key, "" deletes it; a key of an unknown provider is refused.
    client.put("/api/secrets", json={"search:tavily": "tvly-invented-5678"})
    assert client.get("/api/secrets").json()["ai:anthropic"]["set"] is True
    client.put("/api/secrets", json={"ai:anthropic": ""})
    assert client.get("/api/secrets").json()["ai:anthropic"]["set"] is False
    assert client.put("/api/secrets", json={"ai:nope": "x"}).status_code == 422
    # Removing a provider removes its key.
    configure(client, search_providers=[])
    assert "search:tavily" not in client.get("/api/secrets").json()
    configure(client, search_providers=cfg["search_providers"])
    assert client.get("/api/secrets").json()["search:tavily"]["set"] is False
    # API tokens (MCP, agents) can neither read nor write the keys.
    token = client.post("/api/tokens", json={"name": "agent", "scope": "write"}).json()["token"]
    client.post("/api/auth/logout")
    h = {"authorization": f"Bearer {token}"}
    assert client.get("/api/secrets", headers=h).status_code == 403
    assert client.put("/api/secrets", json={"ai:anthropic": "x"}, headers=h).status_code == 403
    assert client.post("/api/ai/models", json={}, headers=h).status_code == 403


def test_R_AI_01_providers_are_validated(client):
    cfg = client.get("/api/config").json()
    bad = [
        [{"id": "a", "kind": "anthropic", "name": "A"}, {"id": "a", "kind": "openai", "name": "B"}],  # same id
        [{"id": "local", "kind": "openai_compatible", "name": "Local"}],  # no base URL
        [{"id": "Bad Id", "kind": "openai", "name": "X"}],
    ]
    for providers in bad:
        assert client.put("/api/config", json={**cfg, "ai_providers": providers}).status_code == 422
    good = [
        {"id": "anthropic", "kind": "anthropic", "name": "Anthropic"},
        {"id": "local", "kind": "openai_compatible", "name": "Local", "base_url": "http://llm.example.test/v1"},
    ]
    assert client.put("/api/config", json={**cfg, "ai_providers": good}).status_code == 200
    assert set(client.get("/api/secrets").json()) == {"ai:anthropic", "ai:local"}


def test_R_AI_02_models_need_the_provider_key(client):
    provider = {"id": "anthropic", "kind": "anthropic", "name": "A"}
    assert client.post("/api/ai/models", json={"provider": provider}).status_code == 409


def test_R_AI_02_models_of_a_provider_not_saved_yet(client, monkeypatch):
    from itadaki.engine import service

    asked = []
    monkeypatch.setattr(service, "list_models", lambda p, key: asked.append((p.url(), key)) or [])
    new = {"id": "local", "kind": "openai_compatible", "name": "L", "base_url": "http://llm.example.test/v1"}
    assert client.post("/api/ai/models", json={"provider": new, "key": " typed "}).status_code == 200
    client.put("/api/secrets", json={"ai:anthropic": "stored-key"})
    known = {"id": "anthropic", "kind": "anthropic", "name": "A"}
    client.post("/api/ai/models", json={"provider": known})
    assert asked == [("http://llm.example.test/v1", "typed"), ("", "stored-key")]
    assert set(client.get("/api/secrets").json()) == {"ai:anthropic"}  # nothing saved


def test_R_AI_02_each_provider_keeps_its_model(client):
    # Before 0.8.9, only the model in use was stored.
    providers = [{"id": "anthropic", "kind": "anthropic", "name": "A"}, {"id": "or", "kind": "openrouter", "name": "O"}]
    configure(client, ai_providers=providers, ai_model={"provider_id": "or", "model": "vendor/x"})
    cfg = client.get("/api/config").json()
    assert [p["model"] for p in cfg["ai_providers"]] == ["", "vendor/x"]
    cfg["ai_providers"][0]["model"] = "claude-a"
    configure(client, ai_providers=cfg["ai_providers"], ai_model={"provider_id": "anthropic", "model": "claude-a"})
    cfg = client.get("/api/config").json()
    assert cfg["ai_model"] == {"provider_id": "anthropic", "model": "claude-a"}
    assert cfg["ai_providers"][1]["model"] == "vendor/x"


def test_R_AI_01_config_of_version_0_1_is_taken_over():
    from itadaki.domain.config import AppConfig, Secrets

    cfg = AppConfig.model_validate(
        {"llm_model": "claude-sonnet-5-5", "web_search": "searxng", "searxng_url": "https://search.example.test"}
    )
    assert (cfg.ai_model.provider_id, cfg.ai_model.model) == ("anthropic", "claude-sonnet-5-5")
    assert cfg.claude_web_search is False
    assert [(s.kind, s.url) for s in cfg.search_providers] == [("searxng", "https://search.example.test")]
    assert AppConfig.model_validate({"web_search": "claude"}).claude_web_search is True
    secrets = Secrets.model_validate({"anthropic_api_key": "sk-ant-x", "tavily_api_key": ""})
    assert secrets.keys == {"ai:anthropic": "sk-ant-x"}


def test_R_SEC_01_engine_without_claude_key_is_refused_before_any_run(tmp_path):
    from fastapi.testclient import TestClient

    from itadaki.app import create_app
    from itadaki.config import Settings

    from .conftest import NOW, PASSWORD

    app = create_app(Settings(data_dir=tmp_path / "d", secure_cookies=False, scheduler=False), clock=lambda: NOW)
    with TestClient(app) as c:
        c.post("/api/auth/setup", json={"code": app.state.setup_code.value, "password": PASSWORD})
        wid = open_week(c)["id"]
        r = c.post(f"/api/weeks/{wid}/engine", json={})
        assert r.status_code == 409 and "Administration" in r.text
        assert c.get(f"/api/weeks/{wid}").json()["last_run"] is None


def test_R_WEEK_02_slot_count_is_set_in_administration(client):
    ids = seed(client)
    wid = open_week(client)["id"]  # 14 slots by default
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids["Hachis test"]}).json()
    last = w["slots"][13]  # next Tuesday lunch
    client.patch(f"/api/weeks/{wid}/slots/{last['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    configure(client, slot_count=13)
    w = client.post(f"/api/weeks/{wid}/typical").json()
    assert len(w["slots"]) == 13 and w["slots"][-1]["day"] == "2026-12-28" and w["slots"][-1]["meal"] == "dinner"
    assert w["counter"]["kept"] == 1 and w["counter"]["placed"] == 0  # the dish goes back to « kept, to place »
    nxt = client.post("/api/weeks/by-date/2026-12-29").json()
    assert len(nxt["slots"]) == 13
    configure(client, slot_count=14)
    w = client.post(f"/api/weeks/{wid}/typical").json()
    assert len(w["slots"]) == 14
    assert client.put("/api/config", json={**client.get("/api/config").json(), "slot_count": 15}).status_code == 422


def test_R_WEEK_09_guests_of_the_whole_week(client):
    ids = seed(client)
    keys = [s["key"] for s in client.get("/api/config").json()["typical_week"]]
    configure(client, people=[{"name": n, "presence": keys} for n in ("A", "B", "C")])
    w = open_week(client)
    url = f"/api/weeks/{w['id']}"
    client.patch(f"{url}/slots/{w['slots'][1]['id']}", json={"guests": 8})
    w = client.patch(url, json={"guests": 4}).json()  # every meal, the one set by hand too
    assert {(s["guests"], s["guests_auto"]) for s in w["slots"]} == {(4, False)}
    w = client.post(f"{url}/proposals", json={"recipe_id": ids["Curry test"]}).json()
    client.patch(f"{url}/slots/{w['slots'][0]['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    items = client.post(f"{url}/shopping").json()["items"]
    assert next(i for i in items if i["name"] == "Poulet")["quantity"] == 600  # 600 g for 4
    w = client.patch(url, json={"checked_habits": []}).json()  # nothing said about the guests: unchanged
    assert {s["guests"] for s in w["slots"]} == {4}
    w = client.patch(url, json={"guests": None}).json()
    assert {(s["guests"], s["guests_auto"]) for s in w["slots"]} == {(3, True)}
    assert client.patch(url, json={"guests": -1}).status_code == 422


def test_R_WEEK_05_guests_follow_administration_until_set_by_hand(client):
    ids = seed(client)
    wid = open_week(client)["id"]  # opened before any guest is configured
    assert client.get(f"/api/weeks/{wid}").json()["slots"][0]["guests"] == 0
    cfg = client.get("/api/config").json()
    all_keys = [s["key"] for s in cfg["typical_week"]]
    configure(client, people=[{"name": "A", "presence": all_keys}, {"name": "B", "presence": all_keys}])
    w = client.get(f"/api/weeks/{wid}").json()
    tue = w["slots"][0]
    assert tue["guests"] == 2 and tue["guests_auto"] is True  # the open week follows the Administration
    w = client.patch(f"/api/weeks/{wid}/slots/{tue['id']}", json={"guests": 5}).json()
    assert (w["slots"][0]["guests"], w["slots"][0]["guests_auto"]) == (5, False)
    configure(client, people=[{"name": "A", "presence": all_keys}])
    w = client.get(f"/api/weeks/{wid}").json()
    assert w["slots"][0]["guests"] == 5 and w["slots"][1]["guests"] == 1
    # The shopping list uses the same numbers.
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids["Curry test"]}).json()
    client.patch(f"/api/weeks/{wid}/slots/{tue['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    items = client.post(f"/api/weeks/{wid}/shopping").json()["items"]
    poulet = next(i for i in items if i["name"] == "Poulet")
    assert poulet["quantity"] == 750  # 600 g for 4, scaled to 5
    w = client.patch(f"/api/weeks/{wid}/slots/{tue['id']}", json={"guests": None}).json()
    assert (w["slots"][0]["guests"], w["slots"][0]["guests_auto"]) == (1, True)


def test_R_WEEK_05_migration_puts_existing_slots_on_automatic(tmp_path):
    import sqlite3

    from alembic import command
    from alembic.config import Config

    from itadaki.db import MIGRATIONS_DIR, make_engine

    engine = make_engine(tmp_path / "m.db")
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "0002")
        conn.exec_driver_sql(
            "INSERT INTO weeks (id, start_date, needs, checked_habits, engine_remarks, updated_at) "
            "VALUES (1, '2026-12-22', '', '[]', '[]', '2026-12-21 09:00:00')"
        )
        conn.exec_driver_sql(
            "INSERT INTO slots (week_id, position, day, meal, covered, guests, event, fixed, "
            "off_track) VALUES (1, 0, '2026-12-22', 'dinner', 1, 0, '', '', '')"
        )
        command.upgrade(cfg, "head")
    assert sqlite3.connect(tmp_path / "m.db").execute("SELECT guests FROM slots").fetchall() == [(None,)]


def test_dates_sent_by_the_api_carry_their_utc_offset(client, box):
    """Bug: SQLite gives back dates without time zone; the browser read them as Paris time (« 60 min » at start)."""
    seed(client)
    wid = open_week(client)["id"]
    run = run_engine(client, wid)["last_run"]
    for key in ("started_at", "finished_at", "step_started_at"):
        assert run[key].endswith(("+00:00", "Z")), (key, run[key])
    recipe = client.get("/api/recipes").json()[0]
    assert recipe["updated_at"].endswith(("+00:00", "Z"))


def test_R_WEEK_06_open_weeks_follow_the_typical_week_until_changed_by_hand(client):
    """Bug: a fixed meal set in Administration did not reach the week already opened."""
    ids = seed(client)
    week = open_week(client)  # 2026-12-22 (Tuesday), opened before the change
    wid = week["id"]
    by_key = {(s["day"], s["meal"]): s for s in week["slots"]}
    wed_lunch, thu_dinner, fri_dinner = (
        by_key[("2026-12-23", "lunch")],
        by_key[("2026-12-24", "dinner")],
        by_key[("2026-12-25", "dinner")],
    )
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids["Curry test"]}).json()
    client.patch(f"/api/weeks/{wid}/slots/{wed_lunch['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    client.patch(f"/api/weeks/{wid}/slots/{fri_dinner['id']}", json={"covered": False})  # changed by hand
    past = client.post("/api/weeks/by-date/2026-12-08").json()  # a past week keeps its history

    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        if s["key"] == "wed-lunch":
            s["fixed"], s["fixed_recipe_id"] = "Raviolis", ids["Pâtes test"]
        if s["key"] in ("thu-dinner", "fri-dinner"):
            s["covered"] = s["key"] == "fri-dinner"
            s["fixed"] = "Pizza" if s["key"] == "fri-dinner" else ""
    configure(client, typical_week=cfg["typical_week"])

    w = client.get(f"/api/weeks/{wid}").json()
    slots = {s["id"]: s for s in w["slots"]}
    assert slots[wed_lunch["id"]]["fixed"] == "Raviolis"
    assert slots[wed_lunch["id"]]["proposal_id"] is None  # the dish goes back to « selected, to place »
    assert w["counter"]["kept"] == 1
    assert slots[thu_dinner["id"]]["covered"] is False
    assert slots[fri_dinner["id"]]["covered"] is False and slots[fri_dinner["id"]]["fixed"] == ""  # by hand: kept
    p = client.get(f"/api/weeks/{past['id']}").json()
    assert all(s["fixed"] == "" and s["covered"] for s in p["slots"])
    # « Load the typical week » applies it to every meal, those changed by hand included.
    w = client.post(f"/api/weeks/{wid}/typical").json()
    fri = next(s for s in w["slots"] if s["id"] == fri_dinner["id"])
    assert fri["covered"] is True and fri["fixed"] == "Pizza"


def test_R_PLACE_01_selected_dishes_go_to_their_planned_meal_else_the_first_free_one(client):
    seed(client)
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        s["covered"] = s["key"] in ("tue-dinner", "wed-lunch", "wed-dinner", "thu-dinner")
        s["fixed"] = "Raviolis" if s["key"] == "wed-lunch" else ""
    configure(client, typical_week=cfg["typical_week"], new_per_week=0)
    week = open_week(client)
    wid = week["id"]
    free = [s for s in week["slots"] if s["covered"] and not s["fixed"]]  # Tue dinner, Wed dinner, Thu dinner
    week = run_engine(client, wid)  # the fake engine plans its dishes in time order
    main = [p for p in week["proposals"]]
    assert len(main) == 3
    for p in main:
        client.patch(f"/api/weeks/{wid}/proposals/{p['id']}", json={"status": "kept"})
    # The meal planned for the second dish is taken by hand: it goes to the first free meal instead.
    client.patch(f"/api/weeks/{wid}/slots/{free[1]['id']}", json={"off_track": "Restaurant"})
    w = client.post(f"/api/weeks/{wid}/place").json()
    on = {s["id"]: s["proposal_id"] for s in w["slots"]}
    assert w["placed_now"] == 2
    assert on[free[0]["id"]] == main[0]["id"]  # its planned meal
    assert on[free[2]["id"]] in (main[1]["id"], main[2]["id"])
    assert all(on[s["id"]] is None for s in w["slots"] if s["fixed"] or not s["covered"])
    # Nothing free any more: the next click places nothing.
    assert client.post(f"/api/weeks/{wid}/place").json()["placed_now"] == 0


def test_R_RECIPE_01_deleting_a_recipe_removes_it_from_every_week(client):
    """Bug: after a recipe was deleted, its proposals stayed in the week with « ? » as name."""
    ids = seed(client)
    week = open_week(client)
    wid = week["id"]
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids["Curry test"]}).json()
    pid = w["proposals"][0]["id"]
    slot = next(s for s in w["slots"] if s["covered"] and not s["fixed"])
    client.patch(f"/api/weeks/{wid}/slots/{slot['id']}", json={"proposal_id": pid})
    client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids["Hachis test"]})
    assert client.delete(f"/api/recipes/{ids['Curry test']}").status_code == 200
    w = client.get(f"/api/weeks/{wid}").json()
    assert [p["label"] for p in w["proposals"]] == ["Hachis test"]
    assert next(s for s in w["slots"] if s["id"] == slot["id"])["proposal_id"] is None


def test_R_RECIPE_01_migration_removes_proposals_of_deleted_recipes(tmp_path):
    import sqlite3

    from alembic import command
    from alembic.config import Config

    from itadaki.db import MIGRATIONS_DIR, make_engine

    engine = make_engine(tmp_path / "m.db")
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "0007")
        conn.exec_driver_sql(
            "INSERT INTO weeks (id, start_date, needs, checked_habits, engine_remarks, updated_at) "
            "VALUES (1, '2026-12-22', '', '[]', '[]', '2026-12-21 09:00:00')"
        )
        for pid, draft in ((1, None), (2, '{"name": "Donburi"}'), (3, "null")):
            conn.exec_driver_sql(
                "INSERT INTO proposals (id, week_id, kind, recipe_id, component_ids, source, bonus, status, reason, "
                "draft) VALUES (?, 1, 'recipe', NULL, '[]', 'known', 0, 'kept', '', ?)",
                (pid, draft),
            )
        conn.exec_driver_sql(
            "INSERT INTO slots (week_id, position, day, meal, covered, event, fixed, off_track, proposal_id, by_hand) "
            "VALUES (1, 0, '2026-12-22', 'dinner', 1, '', '', '', 1, 0)"
        )
        command.upgrade(cfg, "head")
    db = sqlite3.connect(tmp_path / "m.db")
    assert db.execute("SELECT id FROM proposals").fetchall() == [(2,)]  # a discovery draft is not an orphan
    assert db.execute("SELECT proposal_id FROM slots").fetchall() == [(None,)]


def test_R_PLACE_03_moving_a_dish_onto_a_filled_meal_swaps_them(client):
    ids = seed(client)
    week = open_week(client)
    wid = week["id"]
    for name in ("Curry test", "Hachis test"):
        week = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids[name]}).json()
    curry, hachis = (next(p["id"] for p in week["proposals"] if p["label"] == n) for n in ("Curry test", "Hachis test"))
    a, b = [s["id"] for s in week["slots"] if s["covered"] and not s["fixed"]][:2]
    client.patch(f"/api/weeks/{wid}/slots/{a}", json={"proposal_id": curry})
    client.patch(f"/api/weeks/{wid}/slots/{b}", json={"proposal_id": hachis})
    w = client.patch(f"/api/weeks/{wid}/slots/{b}", json={"proposal_id": curry}).json()  # Curry dropped on Hachis
    on = {s["id"]: s["proposal_id"] for s in w["slots"]}
    assert (on[a], on[b]) == (hachis, curry)


def test_R_FOOT_01_footer_state_ai_ready_and_last_engine_run(client):
    state = client.get("/api/meta").json()["state"]
    # nothing chosen yet: the footer sends to Administration; no device, so no reminder shown (R-PUSH-01)
    # R-DISC-04: no night run without an AI
    assert state.pop("discovery") == {"hour": "", "error": "", "last": None}
    assert state.pop("review") == {"error": ""}
    assert state == {"ai_ready": False, "last_run": None, "reminder": {"hour": "", "error": ""}}
    provider = {"id": "anthropic", "kind": "anthropic", "name": "A"}
    configure(client, ai_providers=[provider], ai_model={"provider_id": "anthropic", "model": "claude-opus-5-5"})
    assert client.get("/api/meta").json()["state"]["ai_ready"] is False  # no key yet
    assert client.put("/api/secrets", json={"ai:anthropic": "sk-invented"}).status_code == 200
    assert client.get("/api/meta").json()["state"]["ai_ready"] is True
    week = open_week(client)
    seed(client)
    run_engine(client, week["id"])
    last = client.get("/api/meta").json()["state"]["last_run"]
    assert last["status"] == "done" and last["week_start"] == week["start_date"] and last["at"]
    client.post("/api/auth/logout")
    assert "state" not in client.get("/api/meta").json()  # before login: the name alone


def test_R_ING_01_saved_ingredient_keeps_what_is_bought_as_name(client):
    r = client.post(
        "/api/recipes",
        json={
            "name": "Yakisoba",
            "ingredients": [
                {"name": "Carotte en julienne", "quantity": 1, "unit": ""},
                {"name": "Oignon", "quantity": 1, "unit": "pièce", "detail": "émincé"},
                {"name": "Boeuf haché", "quantity": 250, "unit": "g"},
            ],
        },
    ).json()
    got = [(i["name"], i["detail"]) for i in r["ingredients"]]
    assert got == [("Carotte", "en julienne"), ("Oignon", "émincé"), ("Boeuf haché", "")]


def test_R_ING_01_migration_splits_existing_ingredient_names(tmp_path):
    import sqlite3

    from alembic import command
    from alembic.config import Config

    from itadaki.db import MIGRATIONS_DIR, make_engine

    engine = make_engine(tmp_path / "m.db")
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "0012")
        conn.exec_driver_sql(
            "INSERT INTO recipes (id, name, base_servings, steps, tags, equipment, status, notes, source_url, origin, "
            "created_at, updated_at, photo, country) VALUES (1, 'Japchae', 4, '[]', '[]', '[]', 'to_test', '', '', "
            "'manual', '2026-12-21 09:00:00', '2026-12-21 09:00:00', '', '')"
        )
        conn.exec_driver_sql(
            "INSERT INTO recipe_ingredients (recipe_id, position, name, unit) VALUES "
            "(1, 0, 'Carotte en fines lamelles', ''), (1, 1, 'Riz', 'g')"
        )
        command.upgrade(cfg, "head")
    db = sqlite3.connect(tmp_path / "m.db")
    rows = db.execute("SELECT name, detail FROM recipe_ingredients ORDER BY position").fetchall()
    assert rows == [("Carotte", "en fines lamelles"), ("Riz", "")]


def test_an_idea_is_renamed(client):
    i = client.post("/api/ideas", json={"name": "Tajine"}).json()
    r = client.put(f"/api/ideas/{i['id']}", json={"name": "Tajine de légumes", "note": "hiver"})
    changed = r.json()
    assert (changed["id"], changed["name"], changed["note"]) == (i["id"], "Tajine de légumes", "hiver")
    assert client.put("/api/ideas/999", json={"name": "x"}).status_code == 404


def test_R_WEEK_10_a_fixed_meal_is_freed_for_one_week_then_put_back(client):
    ids = seed(client)
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        if s["key"] == "wed-lunch":
            s["fixed"], s["fixed_recipe_id"] = "Raviolis", ids["Pâtes test"]
    configure(client, typical_week=cfg["typical_week"])
    week = open_week(client)
    slot = next(s for s in week["slots"] if s["fixed"])
    url = f"/api/weeks/{week['id']}/slots/{slot['id']}"

    def wed(w):
        return next(s for s in w["slots"] if s["id"] == slot["id"])

    w = client.patch(url, json={"fixed": ""}).json()
    assert (wed(w)["fixed"], wed(w)["fixed_recipe_id"], wed(w)["typical_fixed"]) == ("", None, "Raviolis")
    assert w["counter"]["to_find"] == week["counter"]["to_find"] + 1  # the engine may fill it
    # Neither the typical week nor the other weeks change, and saving the configuration does not fix it again.
    configure(client, city="Ville test")
    assert wed(client.get(f"/api/weeks/{week['id']}").json())["fixed"] == ""
    after = client.post("/api/weeks/by-date/2026-12-29").json()
    assert [s["fixed"] for s in after["slots"] if s["fixed"]] == ["Raviolis"]

    p = client.post(f"/api/weeks/{week['id']}/proposals", json={"recipe_id": ids["Curry test"]}).json()["proposals"][0]
    client.patch(url, json={"proposal_id": p["id"]})
    w = client.patch(url, json={"fixed": None}).json()
    assert (wed(w)["fixed"], wed(w)["proposal_id"]) == ("Raviolis", None)
    assert w["counter"]["kept"] == 1  # the dish chosen meanwhile waits to be placed
    other = next(s for s in w["slots"] if not s["typical_fixed"])
    r = client.patch(f"/api/weeks/{week['id']}/slots/{other['id']}", json={"fixed": None})
    assert r.status_code == 409
