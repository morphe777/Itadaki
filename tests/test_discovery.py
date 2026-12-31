"""Discovery engine: complete recipes only, never twice the same dish, stock, night run, manual run (R-DISC-01..05)."""

from __future__ import annotations

import time
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from itadaki.domain import discovery as rules
from itadaki.engine import discovery
from itadaki.engine.fake import FakeLLM, FakeWeb
from itadaki.engine.schemas import CritiqueOut, DuplicatesOut
from itadaki.models import Discovery, DiscoveryRun
from itadaki.webpage import Page
from tests.test_api import configure

GOOD = [("Riz", 300, "g"), ("Poulet", 500, "g"), ("Sel", None, "")]
STEPS = ["Cuire le riz.", "Servir."]


def run(client, count=2):
    r = client.post("/api/discoveries/run", json={"count": count})
    assert r.status_code == 200, r.text
    return wait(client)


def wait(client):
    for _ in range(300):
        state = client.get("/api/discoveries").json()
        if state["run"] and state["run"]["status"] != "running":
            return state
        time.sleep(0.02)
    raise AssertionError("discovery still running")


# ---------------------------------------------------------------- rules


def test_R_DISC_01_a_complete_recipe_has_no_problem():
    assert rules.problems(GOOD, STEPS, 4, 25) == []


@pytest.mark.parametrize(
    ("items", "steps", "servings", "minutes"),
    [
        ([], STEPS, 4, 25),
        ([("Riz", None, ""), ("Poulet", 500, "g")], STEPS, 4, 25),  # a main ingredient without quantity
        (GOOD, ["Cuire."], 4, 25),
        (GOOD, STEPS, 4, None),
        ([("Riz", 30, "kg"), ("Poulet", 500, "g")], STEPS, 4, 25),  # 7 kg each
        ([("Riz", 30, "g"), ("Poulet", 50, "g")], STEPS, 4, 25),  # 20 g each
    ],
)
def test_R_DISC_01_incomplete_or_absurd_recipes(items, steps, servings, minutes):
    assert len(rules.problems(items, steps, servings, minutes)) == 1


def test_R_DISC_02_the_same_dish_under_either_name():
    known = rules.Known([("Bol de riz au poulet et à l'œuf", "親子丼 (Oyakodon)"), ("Curry", "")])
    assert known.has("Oyakodon") and known.has("Bols de riz à l'oeuf et au poulet")
    assert known.has("Autre nom", "親子丼")
    assert not known.has("Curry vert") and not known.has("Bol de riz au porc")


def test_R_DISC_03_weighted_rating():
    def page(value, count, best="5", **kw):
        rating = {"ratingValue": value, "ratingCount": count, "bestRating": best}
        return {"recipeIngredient": ["x"], "recipeInstructions": ["y"], "aggregateRating": rating, **kw}

    score = lambda p: rules.page_score(p, 4.0, 5)  # noqa: E731
    assert rules.rating_of(page("9,2", "300", best="10")) == (4.6, 300)
    assert rules.rating_of({"aggregateRating": {"ratingValue": "?"}}) == (None, 0)
    assert score(page("4.7", 900)) > score(page("5", 6))  # 6 perfect reviews do not beat 900 good ones
    assert score(page("3.1", 200)) is None  # badly rated: refused
    assert score(page("1", 2)) is not None  # 2 reviews: the rating does not count
    assert score(None) == 0 < score({"name": "no data"}) < score(page("4.5", 50))


def test_R_DISC_04_how_many_recipes_a_night():
    assert rules.auto_count(30, 10, 3, 0) == 3
    assert rules.auto_count(30, 29, 3, 0) == 1
    assert rules.auto_count(30, 10, 3, 2) == 1
    assert rules.auto_count(30, 40, 3, 0) == 0


def test_R_DISC_05_the_least_present_comes_first():
    stock = [rules.Stocked("JP", "rice", "poultry", 60), rules.Stocked("JP", "noodles", "pork", 45)]
    needs = rules.needs(stock, ["JP", "KR"], 1)
    assert needs["countries"] == ["KR", "JP"]
    assert "rice" not in needs["starches_to_favour"] and "poultry" not in needs["proteins_to_favour"]
    assert "Poireau" in needs["vegetables_in_season"] and "Tomate" not in needs["vegetables_in_season"]
    assert needs["quick_dishes_wanted"] is True


# ---------------------------------------------------------------- manual run


def test_manual_run_fills_the_stock_with_complete_recipes(client):
    state = run(client, 3)
    assert (state["run"]["status"], state["run"]["added"], len(state["items"])) == ("done", 3, 3)
    d = state["items"][0]
    assert d["ingredients"] and len(d["steps"]) >= 2 and d["base_servings"] == 4 and d["minutes"] == 25
    assert d["original_name"].startswith("Tesuto-don") and d["country"] == "JP" and d["source_url"]
    assert (d["source_rating"], d["source_reviews"]) == (4.6, 120)
    assert client.get(d["photo_url"]).headers["content-type"] == "image/png"
    recipes = client.get("/api/recipes").json()  # R-DISC-01: recipes nobody rated yet
    assert [(r["status"], r["origin"]) for r in recipes] == [("discovery", "discovery")] * 3
    # again: other dishes
    names = {x["name"] for x in run(client, 2)["items"]}
    assert len(names) == 5


def test_R_DISC_01_a_discovery_is_a_full_recipe(client):
    d = run(client, 1)["items"][0]
    r = client.get(f"/api/recipes/{d['id']}").json()
    assert r == d and r["photo_url"] and r["source_url"]
    assert "Un peu plus de sauce." in r["notes"] and (r["starch"], r["protein"]) == ("rice", "poultry")
    # R-COOK-01: quantities follow the guests
    kitchen = client.get(f"/api/recipes/{r['id']}/kitchen", params={"guests": 2}).json()
    assert kitchen["sections"][0]["ingredients"][0]["quantity"] == 150


def test_R_DISC_02_a_rejected_discovery_never_comes_back(client, box):
    d = run(client, 1)["items"][0]
    assert client.post(f"/api/discoveries/{d['id']}/reject").json() == {"ok": True}
    assert client.get("/api/discoveries").json()["items"] == []
    assert client.get(f"/api/recipes/{d['id']}").json()["status"] == "failed"
    assert client.post(f"/api/discoveries/{d['id']}/reject").status_code == 409
    box.llm = FakeLLM()  # would number its dishes from 1 again
    names = [x["name"] for x in run(client, 1)["items"]]
    assert names and d["name"] not in names
    asked = next(p for t, p in box.llm.calls if t == "discovery_titles")
    assert any(d["name"] in k for k in asked["known"])


def test_a_run_that_ends_meanwhile_is_seen_whole_or_not_yet(client, app, monkeypatch):
    """Bug: the list read before the end of a run, its state read after: « done » without its recipes."""
    from itadaki import services
    from itadaki.models import DiscoveryRun, Recipe

    with app.state.db.sessions() as s:
        s.add(DiscoveryRun(status="running", trigger="manual", requested=1))
        s.commit()
    real = services.get_config

    def ends_now(db):
        monkeypatch.setattr(services, "get_config", real)
        with app.state.db.sessions() as other:
            other.add(Recipe(name="Trouvée test", base_servings=4, status="discovery"))
            other.scalars(select(DiscoveryRun)).one().status = "done"
            other.commit()
        return real(db)

    monkeypatch.setattr(services, "get_config", ends_now)
    seen = client.get("/api/discoveries").json()
    assert (seen["run"]["status"], len(seen["items"])) in (("running", 0), ("done", 1))
    seen = client.get("/api/discoveries").json()
    assert (seen["run"]["status"], len(seen["items"])) == ("done", 1)


def test_R_DISC_02_the_ai_filter_drops_a_dish_known_under_another_name(client, box):
    class Filter(FakeLLM):
        def structured(self, *, task, payload, **kw):
            if task == "discovery_filter":
                return DuplicatesOut(duplicates=[payload["titles"][0]["name"]])
            return super().structured(task=task, payload=payload, **kw)

    box.llm = Filter()
    assert [x["name"] for x in run(client, 1)["items"]] == ["Donburi test 2"]


def test_a_refused_page_gives_way_to_the_next_one(client, box):
    class TwoPages(FakeWeb):
        def search(self, query):
            return [*super().search(query), *super().search(query + "b")]

    class Picky(FakeLLM):
        refused = 0

        def structured(self, *, task, **kw):
            if task == "discovery_review" and not self.refused:
                self.refused = 1
                return CritiqueOut(ok=False, remarks=["sel oublié"])
            return super().structured(task=task, **kw)

    box.web, box.llm = TwoPages(), Picky()
    state = run(client, 1)
    assert state["run"]["added"] == 1 and state["run"]["tried"] == 1
    assert [t for t, _ in box.llm.calls].count("discovery_write") == 2


def test_R_DISC_01_no_photo_no_discovery(client, box, app):
    class Blind(FakeWeb):
        def picture(self, url):
            raise RuntimeError("404")

    box.web = Blind()
    state = run(client, 1)
    assert state["items"] == [] and state["run"]["status"] == "done"
    assert state["run"]["log"][0] == {
        "title": "Donburi test 1",
        "result": "discarded",
        "reason": "photo introuvable",
    }
    assert state["run"]["tried"] == 3  # it does not try forever
    box.web, box.llm = FakeWeb(), FakeLLM()
    assert run(client, 1)["items"][0]["name"] not in {e["title"] for e in state["run"]["log"]}


def test_R_DISC_01_the_photo_is_searched_when_the_page_has_none(client, box):
    class NoPicture(FakeWeb):
        def page(self, url):
            return Page(**{**super().page(url).__dict__, "image": ""})

        def images(self, query):
            return ["https://img.example.test/a.png"]

    box.web = NoPicture()
    assert run(client, 1)["items"][0]["photo_url"]


def test_R_DISC_01_an_excluded_ingredient_is_refused(client):
    configure(client, allergies=["poulet"])
    state = run(client, 1)
    assert state["items"] == [] and "poulet" in state["run"]["log"][0]["reason"]


def test_part_of_the_titles_comes_from_the_ideas(client):
    configure(client, discovery_ideas_share=50)
    idea = client.post("/api/ideas", json={"name": "Tajine de légumes"}).json()
    items = run(client, 2)["items"]
    d = next(x for x in items if x["name"] == "Tajine de légumes")
    assert next(i for i in client.get("/api/ideas").json() if i["id"] == idea["id"])["recipe_id"] == d["id"]


def test_a_failure_is_shown_and_keeps_what_was_found(client, box):
    class Breaks(FakeLLM):
        def structured(self, *, task, **kw):
            if task == "discovery_write" and any(t == "discovery_write" for t, _ in self.calls):
                raise RuntimeError("API down")
            return super().structured(task=task, **kw)

    box.llm = Breaks()
    state = run(client, 2)
    assert state["run"]["status"] == "failed" and "API down" in state["run"]["error"]
    assert len(state["items"]) == 1


def test_one_run_at_a_time_and_stop_at_the_next_step(app, client, box):
    sessions = app.state.db.sessions
    assert client.post("/api/discoveries/run/cancel").status_code == 409
    run_id = discovery.start_run(sessions, 5, "manual")
    assert client.post("/api/discoveries/run", json={"count": 1}).status_code == 409
    assert client.post("/api/discoveries/run/cancel").status_code == 200
    discovery.execute_run(sessions, app.state.settings.data_dir, run_id, box.llm, box.web, datetime.now(UTC))
    assert client.get("/api/discoveries").json()["run"]["status"] == "cancelled" and box.llm.calls == []


def test_without_internet_search_the_run_is_refused_and_the_reason_shown(client, box):
    assert client.get("/api/discoveries").json()["missing"] == "ai"  # no key in the default configuration
    client.put("/api/secrets", json={"ai:anthropic": "sk-ant-invented-key-1234"})
    configure(client, claude_web_search=False)
    assert client.get("/api/discoveries").json()["missing"] == "search"
    box.web = None
    assert client.post("/api/discoveries/run", json={"count": 1}).status_code == 409


# ---------------------------------------------------------------- night run (R-DISC-04)


@pytest.fixture
def night(app, client):
    client.put("/api/secrets", json={"ai:anthropic": "sk-ant-invented-key-1234"})

    def at(now: datetime):
        """One tick of the scheduler at this time; the started run is waited for."""
        app.state.clock = lambda: now
        with app.state.db.sessions() as db:
            before = db.query(DiscoveryRun).count()
        app.state.discovery_tick()
        for _ in range(300):
            with app.state.db.sessions() as db:
                runs = db.query(DiscoveryRun).order_by(DiscoveryRun.id).all()
                if all(r.status != "running" for r in runs):
                    # dated by the test clock, like the stock
                    for r in runs[before:]:
                        r.started_at = now
                    db.commit()
                    return len(runs) - before
            time.sleep(0.02)
        raise AssertionError("still running")

    return at


DAY = datetime(2026, 12, 21, 9, 0, tzinfo=UTC)
NIGHT = datetime(2026, 12, 22, 2, 1, tzinfo=UTC)  # 03:01 in Paris


def test_R_DISC_04_first_run_the_night_after_then_once_a_day(client, night):
    configure(client, discovery_stock=5, discovery_per_day=3)
    assert night(DAY) == 0  # installed: nothing at once
    assert night(NIGHT - timedelta(minutes=5)) == 0  # 02:56 in Paris
    assert night(NIGHT) == 1 and night(NIGHT + timedelta(hours=5)) == 0
    assert len(client.get("/api/discoveries").json()["items"]) == 3
    assert night(NIGHT + timedelta(days=1)) == 1
    assert len(client.get("/api/discoveries").json()["items"]) == 5  # the target, not 6
    assert night(NIGHT + timedelta(days=2)) == 0  # full


def test_R_DISC_04_a_failed_night_is_tried_again_and_shown(client, box, night):
    class Down(FakeLLM):
        def structured(self, **kw):
            raise RuntimeError("API down")

    configure(client, discovery_per_day=1)
    night(DAY)
    good, box.llm = box.llm, Down()
    assert night(NIGHT) == 1
    assert "API down" in client.get("/api/meta").json()["state"]["discovery"]["error"]
    assert night(NIGHT + timedelta(minutes=30)) == 0
    box.llm = good
    assert night(NIGHT + timedelta(minutes=61)) == 1
    assert client.get("/api/meta").json()["state"]["discovery"]["error"] == ""
    assert len(client.get("/api/discoveries").json()["items"]) == 1


def test_R_DISC_04_switched_off(client, night):
    configure(client, discovery_enabled=False)
    assert night(DAY) == 0 and night(NIGHT) == 0


def test_a_run_cut_by_a_restart_is_failed(app):
    from itadaki.app import create_app

    discovery.start_run(app.state.db.sessions, 1, "manual")
    again = create_app(app.state.settings)
    with again.state.db.sessions() as db:
        r = db.query(DiscoveryRun).one()
        assert r.status == "failed" and "restart" in r.error
        assert db.query(Discovery).count() == 0


def test_recipe_main_foods_and_original_name_set_by_hand(client):
    body = {
        "name": "Riz sauté",
        "original_name": "炒飯",
        "ingredients": [{"name": "Riz", "quantity": 300, "unit": "g"}, {"name": "Œuf", "quantity": 4, "unit": ""}],
    }
    r = client.post("/api/recipes", json=body).json()
    assert (r["starch"], r["protein"], r["original_name"]) == ("rice", "egg", "炒飯")
    r = client.put(f"/api/recipes/{r['id']}", json={**body, "main_protein": "none", "main_starch": "noodles"}).json()
    assert (r["starch"], r["protein"]) == ("noodles", "")
    r = client.put(f"/api/recipes/{r['id']}", json={"name": "Riz sauté"}).json()
    assert r["main_starch"] == "noodles" and r["original_name"] == "炒飯"  # absent = unchanged
    assert client.put(f"/api/recipes/{r['id']}", json={**body, "main_starch": "plastic"}).status_code == 422
    assert [x["id"] for x in client.get("/api/recipes", params={"q": "炒飯"}).json()] == [r["id"]]


@pytest.mark.parametrize(
    ("given", "shown"),
    [
        ("親子丼 (Oyakodon)", "Oyakodon"),
        ("불고기 (Bulgogi)", "Bulgogi"),
        ("Oyakodon (親子丼)", "Oyakodon"),
        ("Bò bún", "Bò bún"),
        ("Pad thaï (poulet)", "Pad thaï (poulet)"),  # nothing to remove
        ("親子丼", ""),  # no reading known: no title rather than an unreadable one
        ("", ""),
    ],
)
def test_R_DISC_06_the_original_title_is_in_our_alphabet(given, shown):
    assert rules.latin_title(given) == shown


def test_R_DISC_01_the_photo_comes_from_the_picture_search_like_the_manual_one(client, box):
    """Bug: the header picture of the page was taken (an empty kitchen), not a picture of the dish."""
    asked, taken = [], []

    class Pictures(FakeWeb):
        def images(self, query):
            asked.append(query)
            return ["https://img.example.test/broken.png", "https://img.example.test/dish.png"]

        def picture(self, url):
            if "broken" in url:
                raise RuntimeError("404")
            taken.append(url)
            return super().picture(url)

    box.web = Pictures()
    d = run(client, 1)["items"][0]
    assert asked == [f"{d['name']} recette"]  # the words of GET /photo-search
    assert taken == ["https://img.example.test/dish.png"]


def test_R_DISC_01_the_header_picture_of_a_site_is_never_the_photo(client, box):
    class HeaderOnly(FakeWeb):
        def page(self, url):
            page = super().page(url)
            recipe = {k: v for k, v in page.recipe.items() if k != "image"}
            return Page(**{**page.__dict__, "recipe": recipe, "image": "https://img.example.test/kitchen.png"})

        def images(self, query):
            return []

    box.web = HeaderOnly()
    state = run(client, 1)
    assert state["items"] == [] and state["run"]["log"][0]["reason"] == "photo introuvable"


def test_R_DISC_06_migration_rewrites_the_titles_already_stored(tmp_path):
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import text

    from itadaki.db import MIGRATIONS_DIR, make_engine

    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    with make_engine(tmp_path / "m.db").begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "0020")
        # the smallest row the table takes: every required column gets a neutral value
        values = {"id": 1, "name": "A", "original_name": "불고기 (Bulgogi)"}
        for _, name, kind, required, default, _ in conn.execute(text("PRAGMA table_info(recipes)")).all():
            if required and default is None and name not in values:
                values[name] = {"JSON": "[]", "INTEGER": 1, "DATETIME": "2026-12-19 00:00:00"}.get(kind, "")
        marks = ", ".join(f":{k}" for k in values)
        conn.execute(text(f"INSERT INTO recipes ({', '.join(values)}) VALUES ({marks})"), values)
        command.upgrade(cfg, "0021")
        assert conn.execute(text("SELECT original_name FROM recipes")).scalar() == "Bulgogi"


def test_R_DISC_07_the_search_details_say_where_each_dish_is_now(client):
    """Bug: « 2 added » but one dish in the list: the other one had been rated since."""
    items = run(client, 3)["items"]
    rated = client.get(f"/api/recipes/{items[0]['id']}").json()
    client.put(f"/api/recipes/{rated['id']}", json={**rated, "status": "again"})
    client.post(f"/api/discoveries/{items[1]['id']}/reject")
    log = {e["title"]: e["result"] for e in client.get("/api/discoveries").json()["run"]["log"]}
    assert [log[d["name"]] for d in items] == ["used", "rejected", "ready"]


# ---------------------------------------------------------------- keywords (R-DISC-08..10), appliances (R-EQUIP-05)


def search(client, **body):
    r = client.post("/api/discoveries/run", json={"count": 1, **body})
    assert r.status_code == 200, r.text
    return wait(client)


def payloads(box, task):
    return [p for t, p in box.llm.calls if t == task]


def test_R_DISC_09_whole_words_singular_or_plural_and_countries():
    assert rules.excluded_by(["riz"], ["Chorizo grillé"]) is None
    assert rules.excluded_by(["champignon"], ["Poêlée de champignons"]) == "champignon"
    assert rules.excluded_by(["beurre de cacahuète"], ["Beurre", "Cacahuète"]) is None  # each text apart
    assert rules.excluded_by(["mexicain"], ["Tacos"], "MX") == "mexicain"
    assert rules.excluded_by(["mexicain"], ["Tacos"], "US") is None
    assert rules.excluded_by([], ["Tacos"], "MX") is None


def test_R_DISC_10_a_combination_is_used_once_and_follows_the_words_asked_for():
    used = [["poulet", "airfryer"]]
    proposed = [["Airfryer", "Poulets"], ["poulet", "miso"], ["boeuf", "miso"], ["poulet", "tacos"], ["", " "]]
    assert rules.new_combos(proposed, ["Poulet"], ["tacos"], used, 5) == [["poulet", "miso"]]
    assert rules.new_combos(proposed, [], [], used, 2) == [["poulet", "miso"], ["boeuf", "miso"]]
    # nothing left: the words asked for, as they are; without any, the titles do without keywords
    assert rules.new_combos([], ["Poulet", "Airfryer"], [], used, 5) == [["Poulet"], ["Airfryer"]]
    assert rules.new_combos([], [], [], used, 5) == []


def test_R_DISC_08_the_keywords_of_a_search_guide_it_and_leave_the_ideas_aside(client, box):
    configure(client, discovery_ideas_share=100, discovery_keywords=["street food"])
    client.post("/api/ideas", json={"name": "Tajine de légumes"})
    state = search(client, keywords=["poulet", "Poulet", "airfryer"])
    assert "Tajine" not in state["items"][0]["name"]
    asked = payloads(box, "discovery_keywords")[0]
    assert asked["focus"] == ["poulet", "airfryer"] and asked["favourites"] == ["street food"]
    combos = state["run"]["combos"]
    assert payloads(box, "discovery_titles")[0]["combos"] == [
        {"id": n, "words": c["words"]} for n, c in enumerate(combos, 1)
    ]
    assert all({"poulet", "airfryer"} & set(c["words"]) for c in combos)
    assert (sum(c["tried"] for c in combos), sum(c["found"] for c in combos)) == (1, 1)


def test_R_DISC_10_the_next_search_knows_what_was_tried(client, box):
    first = {tuple(c["words"]) for c in search(client, keywords=["poulet"])["run"]["combos"]}
    second = {tuple(c["words"]) for c in search(client, keywords=["poulet"])["run"]["combos"]}
    assert first and second and not first & second
    tried = payloads(box, "discovery_keywords")[1]["tried"]
    assert {tuple(c["words"]) for c in tried} == first and sum(c["found"] for c in tried) == 1


def test_R_DISC_09_excluded_words_of_administration_and_of_the_search(client, box):
    configure(client, discovery_excluded=["mexicain"])

    class Titles(FakeLLM):
        def structured(self, *, task, payload, **kw):
            out = super().structured(task=task, payload=payload, **kw)
            if task == "discovery_titles":
                out.titles[0].country = "MX"
                out.titles[1].name = "Riz aux champignons"
                out.titles.append(self._title(payload))
                out.titles[2].name = "Quesadillas"
                out.titles.append(self._title(payload))
            if task == "discovery_filter":
                out.excluded = ["Quesadillas"]  # the meaning is the AI's work
            return out

    box.llm = Titles()
    state = search(client, excluded=["champignon"])
    assert [x["name"] for x in state["items"]] == ["Donburi test 4"]
    assert payloads(box, "discovery_filter")[0]["excluded"] == ["mexicain", "champignon"]
    assert client.get("/api/config").json()["discovery_excluded"] == ["mexicain"]  # that search only


def test_R_DISC_09_an_excluded_ingredient_found_in_the_page_is_refused(client):
    state = search(client, excluded=["poulet"])  # every fake recipe has some
    assert state["items"] == [] and "poulet" in state["run"]["log"][0]["reason"]


def test_R_DISC_08_a_word_cannot_be_wanted_and_excluded(client):
    configure(client, discovery_excluded=["Poulet"])
    body = {"count": 1, "keywords": ["poulets"]}
    assert client.post("/api/discoveries/run", json=body).status_code == 422


class NeedsJuicer(FakeLLM):
    """The first dish needs an appliance."""

    def structured(self, *, task, payload, **kw):
        out = super().structured(task=task, payload=payload, **kw)
        if task == "discovery_titles":
            for title in out.titles:
                if title.name == "Donburi test 1":
                    title.equipment = ["centrifugeuse", "Louche"]
        return out


def test_R_EQUIP_05_a_dish_left_out_for_an_appliance_is_counted_and_costs_nothing(client, box):
    configure(client, equipment=["Four"])
    box.llm = NeedsJuicer()
    state = search(client)
    assert [x["name"] for x in state["items"]] == ["Donburi test 2"] and state["run"]["tried"] == 1
    assert len(payloads(box, "discovery_write")) == 1  # no page read for the refused one
    assert client.get("/api/equipment/missing").json() == [
        {"name": "Centrifugeuse", "count": 1, "dishes": ["Donburi test 1"]}
    ]
    # bought: no longer missing, and the dish may come back
    configure(client, equipment=["Four", "centrifugeuse"])
    assert client.get("/api/equipment/missing").json() == []
    box.llm = NeedsJuicer()
    assert "Donburi test 1" in [x["name"] for x in search(client)["items"]]


def test_R_EQUIP_04_the_recipe_found_keeps_its_appliances_only(client, box):
    class Wrote(FakeLLM):
        def structured(self, *, task, payload, **kw):
            out = super().structured(task=task, payload=payload, **kw)
            if task == "discovery_write":
                out.equipment = ["louche", "four", "Wok"]
            return out

    configure(client, equipment=["Four", "wok"])
    box.llm = Wrote()
    assert search(client)["items"][0]["equipment"] == ["Four", "Wok"]
    configure(client, equipment=["Four"])  # the page needs a wok: refused, counted
    state = search(client)
    assert len(state["items"]) == 1
    assert client.get("/api/equipment/missing").json()[0]["name"] == "Wok"


# ---------------------------------------------------------------- spelling of a keyword (R-DISC-11)


@pytest.mark.parametrize(
    ("typed", "proposed", "kept"),
    [
        ("airfrayer", "airfryer", "airfryer"),
        ("RFryer", "airfryer", "airfryer"),
        ("coréne", " coréen ", "coréen"),
        ("poulet", "volaille", "poulet"),  # another word: refused
        ("porc", "", "porc"),
        ("riz", "riz " * 30, "riz"),
    ],
)
def test_R_DISC_11_only_the_spelling_changes(typed, proposed, kept):
    assert rules.corrected(typed, proposed) == kept


def test_R_DISC_11_without_an_ai_the_word_stays_as_typed(client, box):
    spell = lambda w: client.post("/api/discoveries/spelling", json={"word": w}).json()  # noqa: E731
    assert spell("airfrayer") == {"word": "airfrayer", "checked": False} and box.llm.calls == []  # no key
    client.put("/api/secrets", json={"ai:anthropic": "sk-ant-invented-key-1234"})
    assert spell("  airfrayer ") == {"word": "airfryer", "checked": True}

    class Down(FakeLLM):
        def structured(self, **kw):
            raise RuntimeError("API down")

    box.llm = Down()
    assert spell("airfrayer") == {"word": "airfrayer", "checked": False}


def test_R_DISC_12_the_progress_of_a_search_is_given_by_the_api(app, client):
    discovery.start_run(app.state.db.sessions, 5, "manual")
    run = client.get("/api/discoveries").json()["run"]
    assert run["status"] == "running" and run["started_at"]
    assert (run["requested"], run["added"], run["tried"], run["log"], run["current"]) == (5, 0, 0, [], "")


def test_R_DISC_12_the_keywords_of_the_current_dish_are_given(client, box):
    seen = []

    class Watched(FakeLLM):
        def structured(self, **kw):
            if kw["task"] == "discovery_write":
                seen.append(client.get("/api/discoveries").json()["run"])
            return super().structured(**kw)

    box.llm = Watched()
    client.post("/api/discoveries/run", json={"count": 1, "keywords": ["poulet"]})
    state = wait(client)
    assert seen and seen[0]["current"] and "poulet" in seen[0]["current_words"]
    assert seen[0]["current_words"] in [c["words"] for c in seen[0]["combos"]]
    assert state["run"]["current_words"] == []  # over


def test_R_DISH_01_a_recipe_without_its_side_is_refused(client, box):
    class NoSide(FakeLLM):
        def structured(self, *, task, **kw):
            out = super().structured(task=task, **kw)
            if task == "discovery_write":
                out.ingredients = [i for i in out.ingredients if i.name != "Riz"]
            return out

    box.llm = NoSide()
    state = run(client, 1)
    assert state["items"] == [] and "sans accompagnement" in state["run"]["log"][0]["reason"]


# ---------------------------------------------------------------- the name of the recipe found (R-DISC-14)


@pytest.mark.parametrize(
    ("name", "items", "used", "minutes", "absent"),
    [
        ("Galette aux poireaux et crevettes", ["Oignons nouveaux", "Farine", "Œuf"], [], 15, ["crevette", "poireau"]),
        ("Rôti de porc, purée de panais", ["Rôti de porc", "Beurre"], [], 90, ["panais"]),
        ("Poulet frit à l'airfryer", ["Blanc de poulet", "Riz"], ["Four"], 40, ["Airfryer"]),
        ("Galette de kimchi au œuf", ["Kimchi", "Farine de riz"], [], 24, ["œuf"]),
        ("Penne à la saucisse en 20 minutes", ["Penne", "Chair à saucisse"], [], 30, ["20 min"]),
        # what the recipe holds under another word, or what is not an ingredient
        ("Poulet frit à l'air fryer", ["Hauts de cuisse de poulet", "Riz"], ["Airfryer"], 40, []),
        ("Velouté de courge et œufs mollets", ["Butternut", "Jaunes d'œufs"], [], 40, []),
        ("Chou-fleur rôti et tomates", ["Choux-fleurs", "Coulis de tomate"], ["Four"], 40, []),
        ("Épinards et pois chiches", ["Épinards surgelés", "Pois chiches cuits"], [], 30, []),
        ("Steak de chou-fleur et salade", ["Chou-fleur", "Laitue"], [], 30, []),
        ("Petits fours salés", ["Pâte feuilletée"], [], 30, []),
        ("Penne en 20 min", ["Penne"], [], 20, []),
    ],
)
def test_R_DISC_14_what_a_name_promises_is_in_the_recipe(name, items, used, minutes, absent):
    wrong = rules.misnamed(name, items, used, ["Airfryer", "Four"], minutes)
    assert len(wrong) == len(absent)
    assert all(any(a in w for w in wrong) for a in absent)


class Naming(FakeLLM):
    """Writes the recipes under these names, one after the other, then under the title searched."""

    def __init__(self, *names):
        super().__init__()
        self.names = list(names)

    def structured(self, *, task, **kw):
        out = super().structured(task=task, **kw)
        if task == "discovery_write" and self.names:
            out.name = self.names.pop(0)
        return out


def test_R_DISC_14_the_name_and_the_photo_are_those_of_the_recipe_found(client, box):
    searched = []

    class Pictures(FakeWeb):
        def images(self, query):
            searched.append(query)
            return []

    box.web, box.llm = Pictures(), Naming("Poulet au riz")
    state = run(client, 1)
    assert state["items"][0]["name"] == "Poulet au riz" and searched == ["Poulet au riz recette"]
    entry = state["run"]["log"][0]
    assert (entry["title"], entry["name"], entry["result"]) == ("Donburi test 1", "Poulet au riz", "ready")
    # the title searched is not looked for again either (R-DISC-02)
    box.llm = FakeLLM()
    assert run(client, 1)["run"]["log"][0]["title"] == "Donburi test 2"


def test_R_DISC_14_a_name_that_lies_is_refused(client, box):
    box.llm = Naming(*["Poulet aux crevettes"] * 2)  # two pages are read for a title
    log = run(client, 1)["run"]["log"]
    assert log[0]["result"] == "discarded" and "« crevette »" in log[0]["reason"] and log[1]["result"] == "ready"


def test_R_DISC_14_a_new_name_already_known_is_refused(client, box):
    client.post("/api/recipes", json={"name": "Riz au poulet", "status": "again"})
    box.llm = Naming(*["Riz au poulet"] * 2, *["Poulet sauté"] * 3)  # two pages are read for a title
    state = run(client, 2)
    assert [e["result"] for e in state["run"]["log"]] == ["discarded", "ready", "discarded", "ready"]
    assert "déjà connu" in state["run"]["log"][0]["reason"]
    assert len({r["name"] for r in client.get("/api/recipes").json()}) == 3


# ---------------------------------------------------------------- steps of a recipe being written (R-STEPS-01)


def ask_steps(client, **more):
    recipe = {"name": "Curry de lentilles", "ingredients": [{"name": "Lentilles", "quantity": 300, "unit": "g"}]}
    return client.post("/api/recipes/steps", json={**recipe, **more})


def test_R_STEPS_01_steps_are_proposed_one_per_line_and_nothing_is_saved(client, box):
    r = ask_steps(client, description="Doux et crémeux.")
    assert r.status_code == 200, r.text
    assert r.json() == {"steps": ["Préparer : Lentilles.", "Cuire 20 min à feu doux.", "Servir."]}
    assert client.get("/api/recipes").json() == []
    sent = payloads(box, "recipe_steps")[0]
    assert (sent["recipe"]["name"], sent["recipe"]["description"]) == ("Curry de lentilles", "Doux et crémeux.")
    assert sent["pages"][0]["recipe"]["recipeInstructions"] == ["Cuire."]


def test_R_STEPS_01_the_ai_does_without_the_internet(client, box):
    class Offline(FakeWeb):
        def search(self, query):
            raise RuntimeError("search down")

    class NoPage(FakeWeb):
        def page(self, url):
            raise RuntimeError("404")

    for web in (None, Offline(), NoPage()):
        box.web = web
        assert ask_steps(client, ingredients=[]).json()["steps"][0] == "Préparer : tout."
    assert [p["pages"] for p in payloads(box, "recipe_steps")] == [[], [], []]


def test_R_STEPS_01_a_failure_is_said_and_a_name_is_needed(client, box):
    class Down(FakeLLM):
        def structured(self, **kw):
            raise RuntimeError("API down")

    box.llm = Down()
    r = ask_steps(client)
    assert (r.status_code, r.json()["detail"]) == (502, "the AI gave no steps")
    assert ask_steps(client, name="").status_code == 422


def test_R_STEPS_01_a_number_that_belongs_to_the_step_stays():
    assert rules.tidy_steps(["2 min de repos.", "10) Servir.", "• Mixer."]) == ["2 min de repos.", "Servir.", "Mixer."]


def test_R_STEPS_02_the_markdown_of_a_step_survives_the_ai():
    steps = ["## Viande\nCuire le **bœuf**\n10 min.\n- Remuer", "- Servir.", "## Fin", "2. Dresser."]
    assert rules.tidy_steps(steps) == ["## Viande\nCuire le **bœuf** 10 min.\n- Remuer", "Servir.", "## Fin\nDresser."]


# ---------------------------------------------------------------- a recipe read again by the AI (R-REVIEW-01)


def curry(client, grams):
    items = [{"name": "Lentilles", "quantity": grams, "unit": "g"}, {"name": "Oignon", "quantity": 1, "unit": "pièce"}]
    body = {"name": "Curry", "ingredients": items, "steps": ["Cuire."], "notes": "Trop épais."}
    return client.post("/api/recipes", json=body).json()


def test_R_REVIEW_01_something_wrong_gives_a_version_and_the_recipe_stays(client, box):
    r = curry(client, 3000)
    url = f"/api/recipes/{r['id']}"
    out = client.post(f"{url}/review").json()
    assert len(out["remarks"]) == 1 and out["version"]["ingredients"][0]["quantity"] == 300
    assert client.get(url).json() == r and client.get(f"{url}/versions").json() == []  # nothing saved
    v = client.post(f"{url}/versions", json={**out["version"], "comment": "IA"}).json()
    assert [(c["name"], c["change"]) for c in v["changes"]] == [("Lentilles", "changed")]
    assert (v["comment"], v["step_changes"]) == ("IA", [])
    assert client.get(url).json()["ingredients"] == r["ingredients"]
    sent = payloads(box, "recipe_review")[0]
    assert sent["recipe"]["notes"] == "Trop épais." and sent["pages"]


def test_R_REVIEW_01_nothing_wrong_gives_no_version(client, box):
    r = curry(client, 300)
    assert client.post(f"/api/recipes/{r['id']}/review").json() == {"remarks": [], "version": None}

    class Fussy(FakeLLM):
        def structured(self, **kw):
            out = super().structured(**kw)
            out.ok, out.remarks = False, ["Très bien."]  # says it is wrong, but changes nothing
            return out

    box.llm = Fussy()
    assert client.post(f"/api/recipes/{r['id']}/review").json() == {"remarks": ["Très bien."], "version": None}


def test_R_REVIEW_01_half_an_answer_a_failure_and_an_empty_recipe_are_said(client, box):
    r = curry(client, 3000)

    class Half(FakeLLM):
        def structured(self, **kw):
            out = super().structured(**kw)
            out.steps = []
            return out

    class Down(FakeLLM):
        def structured(self, **kw):
            raise RuntimeError("API down")

    for llm in (Half(), Down()):
        box.llm = llm
        assert client.post(f"/api/recipes/{r['id']}/review").status_code == 502
    empty = client.post("/api/recipes", json={"name": "Vide"}).json()
    assert client.post(f"/api/recipes/{empty['id']}/review").status_code == 409
