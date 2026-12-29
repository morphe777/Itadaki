"""Effort (R-EFFORT-01, R-PLACE-02), estimates (R-ESTIM-01), quiet meals (R-MENU-10), leftovers (R-LEFT-01) and
profiles (R-WEEK-07)."""

from __future__ import annotations

import sqlite3

from itadaki.domain import menu
from itadaki.domain.config import AppConfig
from itadaki.domain.timing import effort_fits, quiet
from itadaki.engine.fake import FakeLLM
from tests.conftest import seed, stock
from tests.test_api import configure, open_week, run_engine
from tests.test_engine import MONDAY, brief, known, new


def typical(client, meals):
    """Covered meals of the typical week: key -> its settings."""
    week = client.get("/api/config").json()["typical_week"]
    for s in week:
        s.update({"covered": s["key"] in meals, "fixed": "", **meals.get(s["key"], {})})
    return week


def recipe(client, name, **kw):
    r = client.post("/api/recipes", json={"name": name, "ingredients": [], "steps": [], **kw})
    assert r.status_code == 200, r.text
    return r.json()


def test_R_PLACE_02_effort_under_the_limit_unknown_only_without_limit():
    assert effort_fits("simple", "simple") and effort_fits("simple", "normal") and effort_fits("normal", "normal")
    assert not effort_fits("normal", "simple") and not effort_fits("elaborate", "normal")
    assert effort_fits("", "elaborate") and not effort_fits("", "normal")
    assert quiet(None, "elaborate") and not quiet(90, "elaborate") and not quiet(None, "normal")


def test_R_EFFORT_01_a_recipe_keeps_its_effort(client):
    r = recipe(client, "Bœuf bourguignon", effort="elaborate")
    assert r["effort"] == "elaborate"
    body = {"name": r["name"]}  # an older client says nothing about it: unchanged
    assert client.put(f"/api/recipes/{r['id']}", json=body).json()["effort"] == "elaborate"
    assert client.put(f"/api/recipes/{r['id']}", json={**body, "effort": ""}).json()["effort"] == ""
    assert client.post("/api/recipes", json={"name": "x", "effort": "hard"}).status_code == 422


def test_R_PLACE_02_an_elaborate_dish_is_placed_on_the_quiet_meal(client):
    week = typical(client, {"thu-dinner": {"max_effort": "simple", "max_minutes": 20}, "sat-dinner": {}})
    configure(client, typical_week=week)
    wid = open_week(client)["id"]
    for name, effort in (("Omelette", "simple"), ("Lasagnes", "elaborate")):
        rid = recipe(client, name, effort=effort, prep_minutes=10)["id"]
        w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": rid}).json()
    for p in w["proposals"]:
        client.patch(f"/api/weeks/{wid}/proposals/{p['id']}", json={"status": "kept"})
    w = client.post(f"/api/weeks/{wid}/place").json()
    names = {p["id"]: p["label"] for p in w["proposals"]}
    by_day = {s["day"]: names[s["proposal_id"]] for s in w["slots"] if s["proposal_id"]}
    assert by_day == {"2026-12-24": "Omelette", "2026-12-26": "Lasagnes"}


def test_R_ESTIM_01_the_engine_fills_what_is_unknown_once_and_replaces_nothing(client, box):
    ids = seed(client)
    given = recipe(client, "Ragoût", prep_minutes=30, cook_minutes=180)
    configure(client, typical_week=typical(client, {"thu-dinner": {"max_minutes": 30}}))
    w = open_week(client)
    run_engine(client, w["id"])
    recipes = {r["id"]: r for r in client.get("/api/recipes").json()}
    curry, ragout, failed = (recipes[i] for i in (ids["Curry test"], given["id"], ids["Gratin raté"]))
    assert (curry["prep_minutes"], curry["cook_minutes"], curry["effort"]) == (10, 15, "simple")
    assert (ragout["prep_minutes"], ragout["cook_minutes"], ragout["effort"]) == (30, 180, "simple")
    assert failed["effort"] == ""  # never proposed: not worth a question
    run_engine(client, w["id"])
    assert [t for t, _ in box.llm.calls].count("recipe_estimate") == 1


def test_R_ESTIM_01_a_failure_does_not_stop_the_menu(client, box):
    class Broken(FakeLLM):
        def structured(self, *, task, **kw):
            if task == "recipe_estimate":
                raise RuntimeError("overloaded")
            return super().structured(task=task, **kw)

    seed(client)
    box.llm = Broken()
    configure(client, typical_week=typical(client, {"sat-dinner": {}}))
    w = run_engine(client, open_week(client)["id"])
    assert w["last_run"]["status"] == "done" and w["proposals"]


def test_R_ESTIM_01_a_discovery_without_effort_gets_one(client, box, tmp_path):
    stock(client, 1)
    db = sqlite3.connect(tmp_path / "data" / "itadaki.db")
    db.execute("UPDATE recipes SET effort = ''")
    db.commit()
    db.close()
    assert client.get("/api/discoveries").json()["items"][0]["effort"] == ""
    configure(client, typical_week=typical(client, {"thu-dinner": {"max_effort": "simple"}}), new_per_week=1)
    w = run_engine(client, open_week(client)["id"])
    assert w["proposals"][0]["effort"] == "simple" and w["proposals"][0]["source"] == "new"


def test_R_PLACE_02_blocking_unknown_time_and_too_much_work():
    meals = [menu.Meal(0, MONDAY, "jeudi soir", 20, "simple")]
    b = brief(
        meals=meals, options=[known(1, "Gratin", effort="normal"), known(2, "Soupe", minutes=15, effort="simple")]
    )
    texts = " ".join(r.text for r in menu.blocking(b, {0: menu.Choice("r1")}))
    assert "temps inconnu" in texts and "trop de travail" in texts
    assert menu.blocking(b, {0: menu.Choice("r2")}) == []
    final, _ = menu.finish(b, {0: menu.Choice("r1")})
    assert final[0].ref == "r2"


def test_R_MENU_10_discoveries_and_elaborate_dishes_go_to_the_quiet_meals():
    meals = [menu.Meal(0, MONDAY, "jeudi soir", 60), menu.Meal(1, MONDAY, "samedi soir")]
    options = [known(1, "Soupe", minutes=20, effort="simple"), new(1, "Bibimbap", minutes=40, effort="normal")]
    b = brief(meals=meals, options=options, new_max=1)
    assert {r.position for r in menu.wishes(b, {0: menu.Choice("d1"), 1: menu.Choice("r1")})} == {0, 1}
    assert menu.wishes(b, {0: menu.Choice("r1"), 1: menu.Choice("d1")}) == []


def test_R_LEFT_01_leftovers_count_in_the_list_the_kitchen_and_the_engine(client, box):
    ids = seed(client)
    week = typical(client, {"tue-dinner": {"leftovers": 2}, "wed-dinner": {}})
    configure(client, typical_week=week, people=[{"name": "A", "presence": ["tue-dinner"]}] * 2)
    w = open_week(client)
    url = f"/api/weeks/{w['id']}"
    tue, wed = (s for s in w["slots"] if s["covered"])
    assert (tue["guests"], tue["leftovers"], wed["leftovers"]) == (2, 2, 0)
    run_engine(client, w["id"])
    meals = next(p for t, p in box.llm.calls if t == "chef")["meals"]
    assert [m["leftovers_for"] for m in meals] == [2, 0]
    w = client.post(f"{url}/proposals", json={"recipe_id": ids["Curry test"]}).json()
    mine = next(p["id"] for p in w["proposals"] if p["source"] == "manual")
    client.patch(f"{url}/slots/{tue['id']}", json={"proposal_id": mine})

    def chicken():
        items = client.post(f"{url}/shopping").json()["items"]
        return next(i for i in items if i["name"] == "Poulet")["quantity"]

    assert chicken() == 600  # 600 g for 4: two guests and two to eat the leftovers
    k = client.get(f"{url}/slots/{tue['id']}/kitchen").json()
    assert (k["guests"], k["leftovers"]) == (4, 2)
    client.patch(f"{url}/slots/{tue['id']}", json={"leftovers": 0})  # this week only
    assert chicken() == 300
    configure(client)  # R-WEEK-06: saved again, the meal changed by hand stays
    assert next(s for s in client.get(url).json()["slots"] if s["id"] == tue["id"])["leftovers"] == 0
    assert client.patch(f"{url}/slots/{tue['id']}", json={"leftovers": -1}).status_code == 422


def test_R_LEFT_02_a_lunch_taken_to_work_is_cooked_with_the_dinner_before(client, box):
    ids = seed(client)
    week = typical(client, {"tue-dinner": {"leftovers": 1}, "wed-lunch": {"lunchboxes": 2}, "wed-dinner": {}})
    next(s for s in week if s["key"] == "wed-lunch")["covered"] = False  # nobody at home: they took their lunch
    configure(client, typical_week=week, people=[{"name": "A", "presence": ["tue-dinner"]}])
    w = open_week(client)
    url = f"/api/weeks/{w['id']}"
    tue, lunch, wed = w["slots"][:3]
    assert (lunch["covered"], lunch["lunchboxes"], lunch["lunchbox_from"]) == (False, 2, tue["id"])
    assert [(s["leftovers"], s["leftovers_for"]) for s in (tue, lunch, wed)] == [(1, 3), (0, 0), (0, 0)]
    run_engine(client, w["id"])
    assert [m["leftovers_for"] for m in next(p for t, p in box.llm.calls if t == "chef")["meals"]] == [3, 0]
    w = client.post(f"{url}/proposals", json={"recipe_id": ids["Curry test"]}).json()
    mine = next(p["id"] for p in w["proposals"] if p["source"] == "manual")
    client.patch(f"{url}/slots/{tue['id']}", json={"proposal_id": mine})

    def chicken():
        items = client.post(f"{url}/shopping").json()["items"]
        return next((i["quantity"] for i in items if i["name"] == "Poulet"), None)

    assert chicken() == 600  # 600 g for 4: one guest, one for the leftovers, two lunches
    k = client.get(f"{url}/slots/{tue['id']}/kitchen").json()
    assert (k["guests"], k["leftovers"]) == (4, 3)

    def patch(slot, **data):
        r = client.patch(f"{url}/slots/{slot['id']}", json=data)
        return r.status_code, {s["id"]: s for s in r.json().get("slots", [])}

    assert patch(lunch, lunchboxes=0)[0] == 200
    assert chicken() == 300
    configure(client)  # R-WEEK-06: changed by hand, it stays
    assert next(s for s in client.get(url).json()["slots"] if s["id"] == lunch["id"])["lunchboxes"] == 0
    # Nothing is cooked the evening before: the lunch says so.
    patch(lunch, lunchboxes=1)
    assert patch(tue, off_track="Restaurant")[1][lunch["id"]]["lunchbox_from"] is None
    assert patch(wed, lunchboxes=1)[0] == 422  # a dinner is not taken to work
    assert patch(lunch, lunchboxes=21)[0] == 422


def test_R_WEEK_07_profiles_are_set_in_administration(client, box):
    seed(client)
    mine = {"id": "apero", "name": "Apéro", "icon": "party", "instruction": "À partager avec les doigts."}
    cfg = client.get("/api/config").json()
    assert [p["id"] for p in cfg["profiles"]] == ["sport", "treat", "light"]
    week = typical(client, {"fri-dinner": {"profile": "apero"}, "sat-dinner": {"profile": "sport"}})
    configure(client, profiles=[*cfg["profiles"], mine], typical_week=week)
    w = open_week(client)
    run_engine(client, w["id"])
    meals = next(p for t, p in box.llm.calls if t == "chef")["meals"]
    assert meals[0]["profile"] == {"name": "Apéro", "instruction": "À partager avec les doigts."}
    # Deleted: its meals are normal again.
    cfg = configure(client, profiles=cfg["profiles"])
    assert next(s for s in cfg["typical_week"] if s["key"] == "fri-dinner")["profile"] == ""
    fri = next(
        s for s in client.get(f"/api/weeks/{w['id']}").json()["slots"] if s["day"] == "2026-12-25" and s["covered"]
    )
    assert fri["profile"] == ""
    twice = {**cfg, "profiles": [mine, mine]}
    assert client.put("/api/config", json=twice).status_code == 422


def test_R_WEEK_07_settings_of_an_older_version_keep_working():
    cfg = AppConfig.model_validate({"typical_week": [{"key": "mon-dinner", "profile": "sport", "max_minutes": 20}]})
    s = cfg.typical("mon-dinner")
    assert (s.profile, s.max_effort, s.leftovers) == ("sport", "elaborate", 0)
