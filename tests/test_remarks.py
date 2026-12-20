"""« The engine notes » on the menu as it stands: rules computed at each reading (R-MENU-11), AI on demand
(R-MENU-12)."""

from __future__ import annotations

import time

from itadaki.engine import service as engine
from itadaki.engine.fake import FakeLLM
from itadaki.models import RUN_REVIEW
from tests.conftest import seed
from tests.test_api import configure, open_week, run_engine
from tests.test_effort import typical


def dish(client, name, *ingredients, **kw):
    items = [{"name": x, "quantity": 100, "unit": "g"} for x in ingredients]
    r = client.post("/api/recipes", json={"name": name, "ingredients": items, "steps": [], **kw})
    assert r.status_code == 200, r.text
    return r.json()


class Table:
    """A week whose meals are filled by hand."""

    def __init__(self, client, meals, **config):
        self.client = client
        configure(client, typical_week=typical(client, meals), bonus_count=0, **config)
        week = open_week(client)
        self.url = f"/api/weeks/{week['id']}"
        self.id = week["id"]
        self.slots = [s for s in week["slots"] if s["covered"]]

    def put(self, n, recipe):
        w = self.client.post(f"{self.url}/proposals", json={"recipe_id": recipe["id"]}).json()
        pid = max(p["id"] for p in w["proposals"] if p["recipe_id"] == recipe["id"])
        return self.move(n, pid)

    def move(self, n, pid):
        r = self.client.patch(f"{self.url}/slots/{self.slots[n]['id']}", json={"proposal_id": pid})
        assert r.status_code == 200, r.text
        return r.json()

    def get(self):
        return self.client.get(self.url).json()

    def shorts(self):
        return [(r["position"], r["short"]) for r in self.get()["engine_remarks"]]

    def review(self):
        assert self.client.post(f"{self.url}/engine/review").status_code == 200
        for _ in range(200):
            w = self.get()
            if w["engine_review"]["status"] != "running":
                return w
            time.sleep(0.02)
        raise AssertionError("still reading")


DINNERS = {"thu-dinner": {}, "fri-dinner": {}, "sat-dinner": {}}


def test_R_MENU_11_the_same_starch_twice_is_said_at_once_and_goes_away(client, box):
    t = Table(client, DINNERS)
    t.put(0, dish(client, "Carbonara", "Pâtes"))
    t.put(1, dish(client, "Bolognaise", "Pâtes"))
    position = t.slots[1]["position"]
    assert t.shorts() == [(position, "Même féculent deux fois de suite")]
    t.move(1, None)
    assert t.shorts() == []
    t.put(2, dish(client, "Lasagnes", "Pâtes"))  # the meal between them is still empty: not in a row
    assert t.shorts() == []
    assert box.llm.calls == []


def test_R_MENU_11_a_dish_put_by_hand_on_a_meal_it_does_not_fit(client):
    t = Table(client, {**DINNERS, "thu-dinner": {"max_minutes": 20, "max_effort": "simple"}})
    t.put(0, dish(client, "Gratin", "Courgette", prep_minutes=60, effort="elaborate"))
    assert {s for _, s in t.shorts()} >= {"Trop long", "Trop de travail"}
    t.move(0, None)
    t.put(0, dish(client, "Mystère"))  # unknown time and effort: nothing is known to be wrong
    assert t.shorts() == []


def test_R_MENU_11_an_excluded_food_comes_first(client):
    t = Table(client, DINNERS, people=[{"name": "A", "dislikes": ["thon"]}])
    t.put(0, dish(client, "Penne", "Pâtes"))
    t.put(1, dish(client, "Pâtes au thon", "Pâtes", "Thon"))
    assert [s for _, s in t.shorts()] == ["Plat à éviter", "Même féculent deux fois de suite"]


def test_R_MENU_11_a_fixed_meal_counts_but_is_never_blamed(client):
    t = Table(client, {"thu-dinner": {"fixed": "Pâtes au beurre"}, "fri-dinner": {"fixed": "Pâtes à l'ail"}})
    assert t.shorts() == []


def test_R_MENU_11_the_dish_next_to_a_fixed_meal_is_the_one_to_change(client):
    t = Table(client, {"thu-dinner": {}, "fri-dinner": {"fixed": "Pâtes au beurre"}})
    t.put(0, dish(client, "Carbonara", "Pâtes"))
    assert t.shorts() == [(t.slots[0]["position"], "Même féculent deux fois de suite")]


def test_R_MENU_11_a_plate_changed_by_hand_is_read_again(client):
    client.post("/api/components/starter")
    parts = client.get("/api/components").json()
    pasta = next(c for c in parts if c["category"] == "starch" and "âtes" in c["name"])
    rice = next(c for c in parts if c["category"] == "starch" and "iz" in c["name"])
    meat = next(c for c in parts if c["category"] == "protein")
    t = Table(client, DINNERS)
    t.put(0, dish(client, "Carbonara", "Pâtes"))
    w = client.post(f"{t.url}/proposals", json={"component_ids": [meat["id"], pasta["id"]]}).json()
    pid = next(p["id"] for p in w["proposals"] if p["kind"] == "plate")
    t.move(1, pid)
    assert "Même féculent deux fois de suite" in [s for _, s in t.shorts()]
    client.put(f"{t.url}/proposals/{pid}/components", json={"component_ids": [meat["id"], rice["id"]]})
    assert "Même féculent deux fois de suite" not in [s for _, s in t.shorts()]


def test_R_MENU_12_the_ai_reads_the_menu_on_the_table_when_asked_and_changes_no_dish(client, box):
    t = Table(client, DINNERS)
    assert t.get()["engine_review"] == {**{"id": None, "possible": False, "stale": False, "status": None, "error": ""}}
    assert client.post(f"{t.url}/engine/review").status_code == 409  # nothing to read
    curry = dish(client, "Curry", "Riz")
    t.put(0, curry)
    t.put(1, dish(client, "Soupe", "Poireau"))
    assert t.get()["engine_review"]["stale"] and box.llm.calls == []
    box.llm.rejections["red_team"] = 1
    before = t.get()
    w = t.review()
    assert [task for task, _ in box.llm.calls].count("chef") == 0
    menu = next(p for task, p in box.llm.calls if task == "nutritionist")["menu"]
    assert [m["dish"]["name"] for m in menu] == ["Curry", "Soupe"]  # the empty meal is not criticised
    assert (w["proposals"], w["slots"]) == (before["proposals"], before["slots"])
    assert [r["short"] for r in w["engine_remarks"]] == ["Trop de féculents"]
    assert not w["engine_review"]["stale"] and w["last_run"] is None
    assert client.get("/api/meta").json()["state"]["last_run"] is None
    # Guests change nothing to the menu; another dish on that meal does: its remark goes, the AI is worth asking.
    client.patch(f"{t.url}/slots/{t.slots[0]['id']}", json={"guests": 5})
    assert not t.get()["engine_review"]["stale"]
    w = t.move(0, None)
    assert w["engine_remarks"] == [] and w["engine_review"]["stale"]
    # Back as it was: the remark holds again, nothing to ask.
    w = t.put(0, curry)
    assert len(w["engine_remarks"]) == 1 and not w["engine_review"]["stale"]
    assert t.review()["engine_remarks"] == []  # read again: the AI has nothing to say any more


def test_R_MENU_12_a_dish_changed_while_the_ai_reads_does_not_get_its_remark(client, app):
    t = Table(client, DINNERS)
    t.put(0, dish(client, "Curry", "Riz"))
    soup = dish(client, "Soupe", "Poireau")

    class Slow(FakeLLM):
        def structured(self, *, task, **kw):
            if task == "nutritionist":
                t.put(0, soup)
            return super().structured(task=task, **kw)

    sessions = app.state.db.sessions
    run_id = engine.start_run(sessions, t.id, "", RUN_REVIEW)
    assert client.post(f"{t.url}/engine/review").status_code == 409  # one at a time
    assert client.post(f"{t.url}/engine", json={}).status_code == 409
    engine.execute_review(sessions, run_id, Slow({"red_team": 1}))
    w = t.get()
    assert w["engine_review"] == {**{"id": run_id, "possible": True, "stale": True, "status": "done", "error": ""}}
    assert w["engine_remarks"] == []


def test_R_MENU_12_a_failed_reading_keeps_the_remarks_and_says_why(client, app):
    t = Table(client, DINNERS)
    t.put(0, dish(client, "Carbonara", "Pâtes"))
    t.put(1, dish(client, "Bolognaise", "Pâtes"))

    class Broken(FakeLLM):
        def structured(self, **kw):
            raise RuntimeError("overloaded")

    run_id = engine.start_run(app.state.db.sessions, t.id, "", RUN_REVIEW)
    engine.execute_review(app.state.db.sessions, run_id, Broken())
    w = t.get()
    assert (w["engine_review"]["status"], w["engine_review"]["error"]) == ("failed", "overloaded")
    assert w["engine_review"]["stale"] and len(w["engine_remarks"]) == 1


def test_R_MENU_12_a_menu_just_made_is_read_and_one_meal_done_again_keeps_the_other_remarks(client, box):
    seed(client)
    t = Table(client, DINNERS, max_iterations=1)
    box.llm.rejections["red_team"] = 1
    w = run_engine(client, t.id)
    first = t.slots[0]["position"]
    assert not w["engine_review"]["stale"]
    assert (first, "Trop de féculents") in t.shorts()
    last = next(p for p in w["proposals"] if p["planned_position"] == t.slots[2]["position"] and not p["bonus"])
    dish(client, "Nouveau", "Brocoli")
    w = run_engine(client, t.id, replace_proposal_id=last["id"])
    assert (first, "Trop de féculents") in t.shorts() and not w["engine_review"]["stale"]
    trace = client.get(f"{t.url}/engine/trace").json()
    t.review()
    assert client.get(f"{t.url}/engine/trace").json() == trace  # a reading is not a menu


def test_R_MENU_09_the_meal_is_said_once_and_the_explanation_stands_alone(client, app):
    """The AI wrote « dimanche 27 soir : » itself, gave no short form, and the app put the meal in front again."""
    t = Table(client, DINNERS)
    t.put(0, dish(client, "Pizza", "Farine"))
    position = t.slots[0]["position"]

    class Wordy(FakeLLM):
        def structured(self, *, task, schema, **kw):
            if task != "nutritionist":
                return super().structured(task=task, schema=schema, **kw)
            text = "Jeudi 24 soir : la pâte est prévue **seule**. Midi : rôti."
            return schema(ok=False, remarks=[{"slot": position, "text": text}])

    sessions = app.state.db.sessions
    engine.execute_review(sessions, engine.start_run(sessions, t.id, "", RUN_REVIEW), Wordy())
    [r] = [x for x in t.get()["engine_remarks"] if x["short"] == ""]
    assert r["detail"] == "La pâte est prévue **seule**. Midi : rôti."
    assert r["text"].lower().count("soir :") == 1 and "**" not in r["text"]
    # Stored by 0.8.1, the meal twice.
    from itadaki.models import Week

    old = "Jeudi 24 soir : jeudi 24 soir : la pâte est seule."
    with sessions() as db, db.begin():
        db.get(Week, t.id).engine_remarks = [
            {"position": position, "short": old + " Trop sec.", "text": old, "by": "nutritionist", "dish": "Pizza"}
        ]
    [r] = [x for x in t.get()["engine_remarks"] if x["short"] == ""]
    assert (r["text"].lower().count("soir :"), r["detail"]) == (1, "La pâte est seule.")


def test_R_MENU_09_the_rules_say_what_matters_without_naming_the_dish(client):
    t = Table(client, {"thu-dinner": {"max_minutes": 20, "max_effort": "simple"}, "fri-dinner": {}})
    t.put(0, dish(client, "Carbonara", "Pâtes", prep_minutes=60, effort="elaborate"))
    t.put(1, dish(client, "Bolognaise", "Pâtes"))
    found = {r["short"]: r["detail"] for r in t.get()["engine_remarks"]}
    assert found["Trop long"] == "**60 min**, pour 20 min au plus."
    assert found["Trop de travail"] == "Plat **élaboré**, pour un repas simple au plus."
    assert found["Même féculent deux fois de suite"] == "**Pâtes**, comme au repas d'à côté."
    assert not any(name in x for x in found.values() for name in ("Carbonara", "Bolognaise"))


def test_R_MENU_09_the_short_form_is_asked_of_the_ai():
    from itadaki.engine.schemas import MenuCritiqueOut

    remark = MenuCritiqueOut.model_json_schema()["$defs"]["SlotRemarkOut"]
    assert set(remark["required"]) == {"slot", "text", "short"}
    assert MenuCritiqueOut.model_validate({"ok": False, "remarks": [{"slot": 0, "text": "x"}]}).remarks[0].short == ""


def test_R_ENG_02_a_run_that_ends_while_the_week_is_read_is_not_half_seen(client, app, monkeypatch):
    """« done » with the menu from before: the page would stop asking, and never show the new one."""
    from itadaki import services
    from itadaki.models import EngineRun, Week

    t = Table(client, DINNERS)
    run_id = engine.start_run(app.state.db.sessions, t.id, "", RUN_REVIEW)
    load = services.load_week

    def load_then_the_run_ends(db, week_id):
        week = load(db, week_id)
        with app.state.db.sessions() as other, other.begin():
            other.get(EngineRun, run_id).status = "done"
            other.get(Week, week_id).reviewed = {"0": "Curry"}
        return week

    monkeypatch.setattr(services, "load_week", load_then_the_run_ends)
    assert t.get()["engine_review"]["status"] == "running"  # all of before, then all of after
    monkeypatch.setattr(services, "load_week", load)
    assert t.get()["engine_review"]["status"] == "done"
