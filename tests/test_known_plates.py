"""Known plates (R-PLATE-04), their photo, and « Add to my week » (R-PLACE-07)."""

from __future__ import annotations

import pytest

from tests.conftest import make_known_plate, seed
from tests.test_api import configure, open_week, run_engine
from tests.test_week_page import only_meals

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


@pytest.fixture
def comps(client):
    client.post("/api/components/starter")
    by: dict[str, list[int]] = {}
    for c in client.get("/api/components").json():
        by.setdefault(c["category"], []).append(c["id"])
    return by


def trio(comps, n=0):
    return [comps[c][n] for c in ("protein", "starch", "vegetable")]


def test_R_PLATE_04_a_plate_to_make_again_is_known_with_its_photo(client, comps):
    p = make_known_plate(client, trio(comps))
    assert (p["status"], p["photo_url"], len(p["component_ids"])) == ("again", "", 3)
    r = client.put(f"/api/plates/{p['id']}/photo", content=PNG, headers={"content-type": "image/png"})
    url = r.json()["photo_url"]
    assert client.get(url).status_code == 200
    # planned again, in another order of components: the same plate, with its photo
    wid = open_week(client)["id"]
    w = client.post(f"/api/weeks/{wid}/proposals", json={"component_ids": trio(comps)[::-1]}).json()
    assert (w["proposals"][0]["known_plate"], w["proposals"][0]["photo_url"]) == (True, url)
    assert client.delete(f"/api/plates/{p['id']}").json() == {"ok": True}
    assert client.get("/api/plates").json() == [] and client.get(url).status_code == 404
    assert client.get(f"/api/weeks/{wid}").json()["proposals"][0]["known_plate"] is False  # still planned


def test_R_PLATE_04_to_improve_is_forgotten_and_failed_is_never_proposed_again(client, comps):
    assert make_known_plate(client, trio(comps), "improve") is None
    failed = make_known_plate(client, trio(comps, 1), "failed")
    assert failed["status"] == "failed"
    p = make_known_plate(client, trio(comps, 1), "again")  # the last rating wins, on one single line
    assert (p["id"], p["status"]) == (failed["id"], "again")


def test_R_PLATE_04_a_known_plate_is_changed_never_twice_the_same(client, comps):
    a, b = make_known_plate(client, trio(comps)), make_known_plate(client, trio(comps, 1))
    r = client.patch(f"/api/plates/{a['id']}", json={"component_ids": trio(comps, 1)})
    assert r.status_code == 409
    r = client.patch(f"/api/plates/{a['id']}", json={"component_ids": trio(comps, 2)})
    assert sorted(r.json()["component_ids"]) == sorted(trio(comps, 2))
    assert client.patch(f"/api/plates/{a['id']}", json={"component_ids": comps["starch"][:2]}).status_code == 422
    # its component is deleted: the plate goes with it
    client.delete(f"/api/components/{comps['starch'][1]}")
    assert [p["id"] for p in client.get("/api/plates").json()] == [a["id"]] != [b["id"]]


def test_R_MENU_02_the_engine_takes_the_known_plates_first(client, box, comps):
    known = make_known_plate(client, trio(comps, 2))
    typical = only_meals(client, {"tue-dinner": None, "wed-dinner": None})
    configure(client, plates_percent=100, new_plates_per_week=1, recent_weeks=0, typical_week=typical)
    w = run_engine(client, open_week(client)["id"])
    assert [p["known_plate"] for p in w["proposals"]] == [True, False]
    chef = next(p for t, p in box.llm.calls if t == "chef")
    assert [sorted(x["components"]) for x in chef["known_plates"]] == [sorted(known["component_ids"])]
    assert chef["share"] == {"discoveries_max": 0, "plates": 2, "new_plates_max": 1}


def test_R_MENU_02_the_share_of_plates_is_a_percentage_or_free(client, box, comps):
    seed(client)
    meals = {f"{d}-dinner": None for d in ("tue", "wed", "thu")}
    configure(client, typical_week=only_meals(client, meals))
    wid = open_week(client)["id"]
    for percent, plates in ((66, 2), (0, 0), (None, None)):
        configure(client, plates_percent=percent)
        run_engine(client, wid)
        assert [p for t, p in box.llm.calls if t == "chef"][-1]["share"]["plates"] == plates


def test_R_PLACE_07_a_recipe_added_to_the_week_waits_to_be_placed_once_only(client, comps):
    ids = seed(client)
    wid = open_week(client)["id"]
    body = {"recipe_id": ids["Curry test"], "once": True}
    w = client.post(f"/api/weeks/{wid}/proposals", json=body).json()
    assert [(p["label"], p["status"], p["planned_position"]) for p in w["proposals"]] == [("Curry test", "kept", None)]
    assert client.post(f"/api/weeks/{wid}/proposals", json=body).status_code == 409
    plate = {"component_ids": trio(comps), "once": True}
    assert client.post(f"/api/weeks/{wid}/proposals", json=plate).status_code == 200
    plate["component_ids"].reverse()
    assert client.post(f"/api/weeks/{wid}/proposals", json=plate).status_code == 409


def test_an_off_track_meal_creates_no_recipe(client):
    """Bug (22-12-2026): the text typed for a meal outside tracking became an empty recipe."""
    w = open_week(client)
    slot = next(s for s in w["slots"] if s["covered"])
    w = client.patch(f"/api/weeks/{w['id']}/slots/{slot['id']}", json={"off_track": "Réveillon"}).json()
    assert next(s for s in w["slots"] if s["id"] == slot["id"])["off_track"] == "Réveillon"
    assert client.get("/api/recipes").json() == [] and w["proposals"] == []
