"""API of the new Week page: select = place, other dish, clear all, base ideas, stop the engine."""

from __future__ import annotations

import threading

import pytest

from itadaki.domain import menu
from itadaki.engine.fake import FakeLLM
from tests.conftest import make_known_plate, seed, stock
from tests.test_api import configure, open_week, run_engine


def recipe(client, name, country="", prep=None):
    r = client.post(
        "/api/recipes",
        json={"name": name, "country": country, "prep_minutes": prep, "ingredients": [], "steps": []},
    )
    assert r.status_code == 200, r.text
    return r.json()["id"]


def only_meals(client, limits):
    """Covered meals of the typical week: key -> max minutes."""
    cfg = client.get("/api/config").json()
    for s in cfg["typical_week"]:
        s["covered"] = s["key"] in limits
        s["fixed"] = ""
        s["max_minutes"] = limits.get(s["key"])
    return cfg["typical_week"]


def test_R_PLACE_04_select_places_the_dish_at_once(client):
    configure(client, typical_week=only_meals(client, {"tue-dinner": 30, "wed-dinner": None}))
    wid = open_week(client)["id"]
    quick, slow = recipe(client, "Rapide", prep=20), recipe(client, "Lent", prep=90)
    for rid in (quick, slow):
        w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": rid}).json()
    by = {p["label"]: p["id"] for p in w["proposals"]}
    for pid in by.values():
        client.patch(f"/api/weeks/{wid}/proposals/{pid}", json={"status": "proposed"})
    w = client.post(f"/api/weeks/{wid}/proposals/{by['Lent']}/select").json()
    assert w["placed"] is True
    on = {(s["day"], s["meal"]): s["proposal_id"] for s in w["slots"] if s["proposal_id"]}
    assert on == {("2026-12-23", "dinner"): by["Lent"]}  # too long for Tuesday (30 min)
    w = client.post(f"/api/weeks/{wid}/proposals/{by['Rapide']}/select").json()
    assert w["placed"] is True
    third = recipe(client, "Encore", prep=10)
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": third}).json()
    pid = next(p["id"] for p in w["proposals"] if p["label"] == "Encore")
    client.patch(f"/api/weeks/{wid}/proposals/{pid}", json={"status": "proposed"})
    w = client.post(f"/api/weeks/{wid}/proposals/{pid}/select").json()
    assert w["placed"] is False  # no free meal: kept, « to place »
    assert next(p for p in w["proposals"] if p["id"] == pid)["status"] == "kept"


def main_of(week):
    return next(p for p in week["proposals"] if p["status"] == "proposed")


def test_R_PROP_02_other_dish_comes_from_what_is_known_without_ai(client, box):
    seed(client)
    configure(client, new_per_week=0, typical_week=only_meals(client, {"tue-dinner": None}))
    wid = open_week(client)["id"]
    first = main_of(run_engine(client, wid))
    calls = len(box.llm.calls)
    w = client.post(f"/api/weeks/{wid}/proposals/{first['id']}/other").json()
    assert next(p for p in w["proposals"] if p["id"] == first["id"])["status"] == "rejected"
    second = main_of(w)
    assert second["planned_position"] == first["planned_position"]
    assert {first["label"], second["label"]} == {"Hachis test", "Curry test"}  # the known ones first
    third = main_of(client.post(f"/api/weeks/{wid}/proposals/{second['id']}/other").json())
    assert third["label"] == "Pâtes test"  # then a discovery; never « Gratin raté »
    assert client.post(f"/api/weeks/{wid}/proposals/{third['id']}/other").status_code == 409
    assert len(box.llm.calls) == calls  # no AI call
    # R-DISC-02: « Other dish » rejects nothing for good
    assert client.get(f"/api/recipes/{third['recipe_id']}").json()["status"] == "discovery"


def test_R_PROP_02_other_dish_follows_the_rules_of_the_engine(client):
    configure(client, typical_week=only_meals(client, {"tue-dinner": 30, "wed-dinner": None}))
    wid = open_week(client)["id"]
    ids = [recipe(client, n, prep=m) for n, m in (("Un", 10), ("Deux", 10), ("Long", 90))]
    w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": ids[0]}).json()
    slot = next(s for s in w["slots"] if s["max_minutes"] == 30)
    pid = w["proposals"][0]["id"]
    client.patch(f"/api/weeks/{wid}/slots/{slot['id']}", json={"proposal_id": pid})
    other = main_of(client.post(f"/api/weeks/{wid}/proposals/{pid}/other").json())
    assert (other["label"], other["planned_position"]) == ("Deux", slot["position"])
    assert client.post(f"/api/weeks/{wid}/proposals/{other['id']}/other").status_code == 409  # « Long »: too long


def test_R_PROP_02_a_plate_gives_way_to_a_known_plate_first(client):
    seed(client)
    client.post("/api/components/starter")
    typical = only_meals(client, {"tue-dinner": None})
    configure(client, plates_percent=100, typical_week=typical)
    wid = open_week(client)["id"]
    new = main_of(run_engine(client, wid))
    assert (new["kind"], new["known_plate"], new["photo_url"]) == ("plate", False, "")
    by = {}
    for c in client.get("/api/components").json():
        by.setdefault(c["category"], []).append(c["id"])
    known = make_known_plate(client, [by["protein"][3], by["starch"][3], by["vegetable"][3]])
    w = client.post(f"/api/weeks/{wid}/proposals/{new['id']}/other").json()
    other = main_of(w)
    assert (other["kind"], other["known_plate"]) == ("plate", True)
    assert sorted(other["component_ids"]) == sorted(known["component_ids"])


def test_R_PROP_03_clear_all_keeps_placed_and_rejected_dishes(client):
    seed(client)
    meals = {"tue-dinner": None, "wed-dinner": None, "thu-dinner": None}
    configure(client, new_per_week=0, typical_week=only_meals(client, meals))
    wid = open_week(client)["id"]
    w = run_engine(client, wid)
    proposed = [p for p in w["proposals"] if p["status"] == "proposed"]
    client.post(f"/api/weeks/{wid}/proposals/{proposed[0]['id']}/select")
    client.patch(f"/api/weeks/{wid}/proposals/{proposed[1]['id']}", json={"status": "rejected"})
    w = client.delete(f"/api/weeks/{wid}/proposals").json()
    assert w["removed"] == len(proposed) - 2
    assert sorted(p["status"] for p in w["proposals"]) == ["kept", "rejected"]


def test_R_ENG_03_a_run_cancelled_before_it_starts_does_nothing(app, client, box):
    from itadaki.engine import service as engine

    seed(client)
    wid = open_week(client)["id"]
    assert client.post(f"/api/weeks/{wid}/engine/cancel").status_code == 409  # nothing runs
    sessions = app.state.db.sessions
    run_id = engine.start_run(sessions, wid, "")
    assert engine.cancel_run(sessions, wid)
    w = client.get(f"/api/weeks/{wid}").json()
    assert w["last_run"]["status"] == "cancelled"  # at once
    engine.execute_run(sessions, run_id, box.llm)
    w = client.get(f"/api/weeks/{wid}").json()
    assert w["last_run"]["status"] == "cancelled"
    assert w["proposals"] == [] and box.llm.calls == []  # stopped before any AI call


class Slow(FakeLLM):
    """One AI call that does not come back before it is told to, then answers or fails."""

    def __init__(self, held, fails):
        super().__init__()
        self.held, self.fails = held, fails
        self.reached, self.go = threading.Event(), threading.Event()

    def structured(self, *, task, **kw):
        if task == self.held:
            self.reached.set()
            assert self.go.wait(10)
            if self.fails:
                raise RuntimeError("API down")
        return super().structured(task=task, **kw)


@pytest.mark.parametrize("held", ["recipe_estimate", "chef", "red_team"])
@pytest.mark.parametrize("fails", [False, True])
def test_R_ENG_03_a_late_answer_of_the_ai_never_touches_the_menu(client, box, held, fails):
    seed(client)
    meals = {"tue-dinner": None, "wed-dinner": None, "thu-dinner": None}
    configure(client, new_per_week=0, typical_week=only_meals(client, meals))
    wid = open_week(client)["id"]
    first = run_engine(client, wid)
    client.post("/api/recipes", json={"name": "Sans temps", "status": "again"})  # something to estimate
    before = client.get(f"/api/weeks/{wid}").json()
    assert first["proposals"]

    box.llm = slow = Slow(held, fails)
    late = client.post(f"/api/weeks/{wid}/engine", json={}).json()["run_id"]
    assert slow.reached.wait(10)
    assert client.post(f"/api/weeks/{wid}/engine/cancel").status_code == 200
    w = client.get(f"/api/weeks/{wid}").json()  # at once, while the AI still works
    assert w["last_run"]["status"] == "cancelled" and w["last_run"]["finished_at"]
    assert (w["proposals"], w["slots"]) == (before["proposals"], before["slots"])

    box.llm = FakeLLM()
    after = run_engine(client, wid)  # another run does not wait for it
    assert after["last_run"]["status"] == "done"
    slow.go.set()
    for t in threading.enumerate():
        if t.name == f"engine-run-{late}":
            t.join(10)
    w = client.get(f"/api/weeks/{wid}").json()
    assert (w["last_run"], w["proposals"], w["slots"]) == (after["last_run"], after["proposals"], after["slots"])


def test_R_MENU_01_a_new_run_completes_the_menu(client):
    """The dishes chosen stay where they are; only the free meals get a proposal, in place of those not chosen."""
    seed(client)
    meals = {"tue-dinner": None, "wed-dinner": None, "thu-dinner": None}
    configure(client, new_per_week=0, typical_week=only_meals(client, meals))
    wid = open_week(client)["id"]
    first = run_engine(client, wid)["proposals"]
    client.post(f"/api/weeks/{wid}/proposals/{first[0]['id']}/select")
    before = client.get(f"/api/weeks/{wid}").json()["slots"]
    w = run_engine(client, wid)
    assert w["slots"] == before and any(s["proposal_id"] == first[0]["id"] for s in w["slots"])
    ids = {p["id"]: p["status"] for p in w["proposals"]}
    assert ids[first[0]["id"]] == "kept" and len(ids) == len(first)  # those not chosen are replaced, not added up
    taken = {s["position"] for s in w["slots"] if s["proposal_id"]}
    assert taken.isdisjoint(p["planned_position"] for p in w["proposals"] if p["status"] == "proposed")


def test_R_PROP_01_a_discovery_dropped_on_a_meal_is_kept(client):
    """Bug: dropping a discovery straight on a meal marked it kept without its recipe."""
    stock(client, 1)
    configure(client, new_per_week=1, typical_week=only_meals(client, {"tue-dinner": None}))
    wid = open_week(client)["id"]
    w = run_engine(client, wid)
    new = next(p for p in w["proposals"] if p["source"] == "new")
    slot = next(s for s in w["slots"] if s["covered"])
    w = client.patch(f"/api/weeks/{wid}/slots/{slot['id']}", json={"proposal_id": new["id"]}).json()
    placed = next(p for p in w["proposals"] if p["id"] == new["id"])
    assert placed["status"] == "kept" and placed["recipe_status"] == "discovery"


def test_week_has_no_one_off_needs_any_more(client):
    """One-off needs of the week removed (Mehdi, 18-12-2026): not in the week, not settable, not sent to the AI."""
    week = open_week(client)
    assert "needs" not in week
    r = client.patch(f"/api/weeks/{week['id']}", json={"needs": "picnic"})
    assert r.status_code == 200 and "needs" not in r.json()


def test_R_MENU_01_redo_one_meal_leaves_the_others(client, box):
    seed(client)
    stock(client, 1)
    meals = {"tue-dinner": None, "wed-dinner": None}
    configure(client, new_per_week=0, typical_week=only_meals(client, meals))
    wid = open_week(client)["id"]
    w = run_engine(client, wid)
    first, second = sorted((p for p in w["proposals"]), key=lambda p: p["planned_position"])
    slot = next(s for s in w["slots"] if s["position"] == first["planned_position"])
    w = run_engine(client, wid, slot_id=slot["id"], instruction="léger")
    status = {p["id"]: p["status"] for p in w["proposals"]}
    assert (status[first["id"]], status[second["id"]]) == ("rejected", "proposed")
    fresh = [p for p in w["proposals"] if p["status"] == "proposed" and p["id"] != second["id"]]
    assert [p["planned_position"] for p in fresh] == [first["planned_position"]]
    chef = [p for t, p in box.llm.calls if t == "chef"][-1]
    assert [x["dish"] for x in chef["locked"]] == [second["label"]]  # it counts in the rules


def test_R_MENU_05_no_other_dish_keeps_the_one_there(client):
    recipe(client, "Seul")
    configure(client, typical_week=only_meals(client, {"tue-dinner": 30}))
    wid = open_week(client)["id"]
    p = run_engine(client, wid)["proposals"][0]
    recipe(client, "Trop long", prep=90)
    w = run_engine(client, wid, replace_proposal_id=p["id"])
    assert next(x for x in w["proposals"] if x["id"] == p["id"])["status"] == "proposed"
    remark = w["engine_remarks"][0]  # R-MENU-09: a few words for the line, the whole sentence behind it
    assert remark["short"] == "Aucun plat possible" and "30 min" in remark["text"]
    assert remark["position"] == p["planned_position"]


def test_R_MENU_03_forbidden_dishes_are_never_offered(client, box):
    seed(client)
    people = [{"name": "A", "dislikes": ["poulet"]}]
    configure(client, people=people, new_per_week=0, typical_week=only_meals(client, {"tue-dinner": None}))
    wid = open_week(client)["id"]
    w = run_engine(client, wid)
    chef = next(p for t, p in box.llm.calls if t == "chef")
    assert sorted(d["name"] for d in chef["dishes"]) == ["Hachis test", "Pâtes test"]
    assert "Curry test" not in [p["label"] for p in w["proposals"]]
    trace = client.get(f"/api/weeks/{wid}/engine/trace").json()  # R-MENU-07
    assert {x["dish"] for x in trace["dropped"]} == {"Curry test", "Gratin raté"}
    assert trace["turns"][0]["menu"][0]["dish"] == "Hachis test"


def test_R_MENU_02_empty_stock_is_said_and_nothing_at_all_is_refused(client):
    configure(client, typical_week=only_meals(client, {"tue-dinner": None}))
    wid = open_week(client)["id"]
    r = client.post(f"/api/weeks/{wid}/engine", json={})
    assert r.status_code == 409 and "no dish to propose" in r.text
    client.post("/api/recipes", json={"name": "Hachis test", "status": "again"})
    assert any("Stock de découvertes vide" in x["text"] for x in run_engine(client, wid)["engine_remarks"])


def test_R_DISC_02_another_dish_does_not_reject_a_discovery_for_good(client):
    stock(client, 2)
    configure(client, new_per_week=2, typical_week=only_meals(client, {"tue-dinner": None}))
    wid = open_week(client)["id"]
    p = next(p for p in run_engine(client, wid)["proposals"])
    assert p["photo_url"] and p["original_name"]
    run_engine(client, wid, replace_proposal_id=p["id"])
    assert len(client.get("/api/discoveries").json()["items"]) == 2
    # rejected by hand: never again; « Undo » makes it a discovery again
    main = next(p for p in client.get(f"/api/weeks/{wid}").json()["proposals"] if p["status"] == "proposed")
    for status, left in (("rejected", 1), ("proposed", 2)):
        client.patch(f"/api/weeks/{wid}/proposals/{main['id']}", json={"status": status})
        assert len(client.get("/api/discoveries").json()["items"]) == left


def test_R_MENU_02_plates_are_composed_with_the_components(client):
    client.post("/api/components/starter")
    configure(client, plates_percent=100, typical_week=only_meals(client, {"tue-dinner": None}))
    p = run_engine(client, open_week(client)["id"])["proposals"][0]
    assert (p["kind"], p["source"], len(p["component_ids"])) == ("plate", "plate", 3)


def test_R_WEEK_07_profile_of_the_typical_week_reaches_the_engine_and_changes_by_meal(client, box):
    seed(client)
    typical = only_meals(client, {"tue-dinner": None, "wed-dinner": None})
    for s in typical:
        s["profile"] = "sport" if s["key"] == "tue-dinner" else ""
    configure(client, typical_week=typical)
    w = open_week(client)
    tue, wed = (s for s in w["slots"] if s["covered"])
    assert (tue["profile"], wed["profile"]) == ("sport", "")
    client.patch(f"/api/weeks/{w['id']}/slots/{wed['id']}", json={"profile": "light"})
    assert client.patch(f"/api/weeks/{w['id']}/slots/{wed['id']}", json={"profile": "x"}).status_code == 422
    configure(client)  # R-WEEK-06: saving Administration leaves the meal changed by hand
    run_engine(client, w["id"])
    for task in ("chef", "nutritionist"):
        payload = next(p for t, p in box.llm.calls if t == task)
        profiles = [m["profile"] for m in payload["meals" if task == "chef" else "menu"]]
        assert [p["name"] for p in profiles] == ["Sport", "Léger"] and all(p["instruction"] for p in profiles)


def test_R_WEEK_08_a_fixed_meal_may_hold_for_some_seasons_only(client):
    typical = only_meals(client, {"tue-dinner": None, "wed-dinner": None, "thu-dinner": None})
    fixed = {"tue-dinner": ("Raclette", ["winter"]), "wed-dinner": ("Salade", ["spring", "summer"])}
    for s in typical:
        s["fixed"], s["fixed_seasons"] = fixed.get(s["key"], ("", []))
    configure(client, typical_week=typical)
    winter = open_week(client)
    assert [s["fixed"] for s in winter["slots"] if s["covered"]] == ["Raclette", "", ""]
    summer = client.post("/api/weeks/by-date/2027-07-06").json()
    assert [s["fixed"] for s in summer["slots"] if s["covered"]] == ["", "Salade", ""]
    # the day decides, not the start of the week: Tuesday 23-02 is winter, Wednesday 03-03 is spring
    edge = client.post("/api/weeks/by-date/2027-03-02").json()
    assert [s["fixed"] for s in edge["slots"] if s["covered"]] == ["", "Salade", ""]


def test_R_MENU_01_a_meal_outside_tracking_is_not_redone(client):
    seed(client)
    w = open_week(client)
    slot = w["slots"][0]
    client.patch(f"/api/weeks/{w['id']}/slots/{slot['id']}", json={"off_track": "Restaurant"})
    assert client.post(f"/api/weeks/{w['id']}/engine", json={"slot_id": slot["id"]}).status_code == 409


def test_R_MENU_08_a_dish_waiting_to_be_placed_keeps_no_meal(client):
    """Week of 22-12-2026: dishes taken off three dinners, others still waiting: « no meal to find »."""
    seed(client)
    configure(client, typical_week=only_meals(client, {"tue-dinner": None, "wed-dinner": None}))
    week = open_week(client)
    wid, slots = week["id"], [s for s in week["slots"] if s["covered"]]
    for n, slot in enumerate(slots):
        w = client.post(f"/api/weeks/{wid}/proposals", json={"recipe_id": recipe(client, f"Retiré {n}")}).json()
        pid = next(p["id"] for p in w["proposals"] if p["label"] == f"Retiré {n}")
        client.patch(f"/api/weeks/{wid}/slots/{slot['id']}", json={"proposal_id": pid})
        client.patch(f"/api/weeks/{wid}/slots/{slot['id']}", json={"proposal_id": None})
    w = run_engine(client, wid)
    proposed = [p for p in w["proposals"] if p["status"] == "proposed"]
    assert {p["planned_position"] for p in proposed} == {s["position"] for s in slots}
    assert not any(p["label"].startswith("Retiré") for p in w["proposals"] if p["status"] == "proposed")  # not again
    assert [p["status"] for p in w["proposals"] if p["label"].startswith("Retiré")] == ["kept", "kept"]  # still there


def test_R_MENU_09_remarks_have_a_short_form(client, box):
    seed(client)
    configure(client, max_iterations=1, typical_week=only_meals(client, {"tue-dinner": None}))
    wid = open_week(client)["id"]
    box.llm.rejections["red_team"] = 1
    w = run_engine(client, wid)
    said = next(r for r in w["engine_remarks"] if "red_team" in r["text"])
    assert (said["short"], said["position"]) == ("Trop de féculents", w["slots"][0]["position"])
    assert all(r["short"] for r in w["engine_remarks"])


def test_R_MENU_09_every_remark_of_a_given_menu_has_a_short_form():
    being_made = {"empty", "unknown", "plate", "time_unknown", "limit"}  # only while a menu is made
    for lang in ("fr", "en"):
        assert set(menu.TEXT[lang]) - being_made == set(menu.SHORT[lang]) - {"forbidden"}
        never_shown = being_made | {"less_new", "less_plate", "less_new_plate", "want_plate"}
        assert set(menu.TEXT[lang]) - never_shown <= set(menu.DETAIL[lang])
        assert len(set(menu.SHORT[lang].values())) == len(menu.SHORT[lang])  # one name per type
