"""What the phone and the kitchen need: R-WEEK-12 (the week going on), R-SHOP-08..10 (bought, received, next order),
R-IDEA-01 (an idea with its photo), R-IMPORT-03 (a recipe read on a photo)."""

from __future__ import annotations

from datetime import UTC, datetime

import httpx
import pytest

from itadaki.domain.week import meal_of, week_going_on
from itadaki.engine.fake import FakeLLM
from itadaki.engine.llm import ClaudeLLM, LLMError, OpenAICompatibleLLM
from itadaki.engine.schemas import CritiqueOut
from tests.test_photos import JPEG, PNG, files
from tests.test_shopping_list import guests, items
from tests.test_stock import linked, week_with

TUESDAY = 1


@pytest.mark.parametrize(
    ("now", "start_meal", "start", "meal"),
    [
        (datetime(2026, 12, 30, 9, tzinfo=UTC), "dinner", "2026-12-29", "lunch"),  # Wednesday
        (datetime(2027, 1, 4, 20, tzinfo=UTC), "dinner", "2026-12-29", "dinner"),  # Monday evening
        (datetime(2027, 1, 5, 11, tzinfo=UTC), "dinner", "2026-12-29", "lunch"),  # the last lunch, on the start day
        (datetime(2027, 1, 5, 14, tzinfo=UTC), "dinner", "2027-01-05", "dinner"),  # 3 pm in Paris: the new week
        (datetime(2027, 1, 5, 6, tzinfo=UTC), "lunch", "2027-01-05", "lunch"),
        (datetime(2027, 1, 4, 23, 30, tzinfo=UTC), "lunch", "2027-01-05", "lunch"),  # already Tuesday in Paris
        (datetime(2026, 7, 7, 13, tzinfo=UTC), "dinner", "2026-07-07", "dinner"),  # summer time
    ],
)
def test_R_WEEK_12_the_week_going_on(now, start_meal, start, meal):
    assert (week_going_on(now, TUESDAY, start_meal).isoformat(), meal_of(now)) == (start, meal)


def test_R_WEEK_12_the_week_to_plan_and_the_one_going_on(client, app):
    app.state.clock = lambda: datetime(2026, 12, 30, 18, tzinfo=UTC)
    assert client.get("/api/weeks/current").json() == {
        "start_date": "2027-01-05",
        "today": "2026-12-30",
        "going_on": "2026-12-29",
        "meal": "dinner",
    }


def test_R_SHOP_08_a_line_bought_stays_so_until_more_is_needed(client):
    wid = week_with(client, "2026-12-29", ("Riz test", 400, "g"), ("Ail test", 1, "pièce"))
    before = items(client, wid)
    assert not any(i["bought"] for i in before.values())
    for i in before.values():
        r = client.patch(f"/api/weeks/{wid}/shopping/items/{i['id']}", json={"bought": True})
        assert r.status_code == 200, r.text
    assert all(i["bought"] for i in items(client, wid).values())
    guests(client, wid, 2)  # less: nothing to buy
    assert all(i["bought"] for i in items(client, wid).values())
    guests(client, wid, 8)
    assert not any(i["bought"] for i in items(client, wid).values())


def test_R_SHOP_09_the_order_received_ticks_what_is_said(client):
    wid = week_with(client, "2026-12-29", ("Riz test", 400, "g"), ("Ail test", 1, "pièce"))
    lines = items(client, wid)
    ids = [i["id"] for i in lines.values()]
    url = f"/api/weeks/{wid}/shopping"
    got = client.put(f"{url}/bought", json={"items": ids, "received": True}).json()
    assert got["received_at"] and all(i["bought"] for i in got["items"])
    client.patch(f"{url}/items/{lines['Ail test']['id']}", json={"bought": False})  # missing in the order
    got = client.get(url).json()
    assert [i["name"] for i in got["items"] if not i["bought"]] == ["Ail test"] and got["received_at"]
    got = client.put(f"{url}/bought", json={"items": [], "received": False}).json()  # undone
    assert got["received_at"] is None and not any(i["bought"] for i in got["items"])


def test_R_SHOP_10_a_product_goes_to_the_next_order_once(client):
    # Monday 21-12: the order of the week of the 22nd.
    first = client.post("/api/shopping/next", json={"name": " Piles  test "}).json()
    assert (first["start_date"], first["name"]) == ("2026-12-22", "Piles test")
    assert client.post("/api/shopping/next", json={"name": "piles test"}).json() == first  # sent again
    url = f"/api/weeks/{first['week_id']}/shopping"
    assert [i["origin"] for i in client.get(url).json()["items"]] == ["notepad"]
    client.put(f"{url}/bought", json={"items": [first["item_id"]], "received": True})
    after = client.post("/api/shopping/next", json={"name": "Piles test"}).json()
    assert after["start_date"] == "2026-12-29"  # that order is over
    assert client.post("/api/shopping/next", json={"name": "  "}).status_code == 422


def test_R_SHOP_10_none_left_in_the_kitchen_is_bought(client):
    linked(client, "Riz test", 1, "kg")
    client.put("/api/ingredients/home", json={"names": ["Riz test"], "home": "have"})
    wid = week_with(client, "2026-12-22", ("Riz test", 400, "g"))
    line = items(client, wid)["Riz test"]
    view = client.get(f"/api/weeks/{wid}/shopping").json()["products"]["lines"]
    assert view[str(line["id"])]["ignored"]  # thought to be at home
    said = client.post("/api/shopping/next", json={"name": "Riz test", "none_left": True}).json()
    assert said["item_id"] == line["id"]
    view = client.get(f"/api/weeks/{wid}/shopping").json()["products"]["lines"]
    assert not view[str(line["id"])]["ignored"]


def test_R_SHOP_10_none_left_then_the_menu_asks_for_it(client):
    said = client.post("/api/shopping/next", json={"name": "Riz test", "none_left": True}).json()
    wid = week_with(client, "2026-12-22", ("Riz test", 400, "g"))
    assert wid == said["week_id"]
    lst = client.post(f"/api/weeks/{wid}/shopping").json()
    assert [(i["name"], i["quantity"], i["origin"]) for i in lst["items"]] == [("Riz test", 400, "menu")]
    # Deleted from the menu, then none is left after all: it stays.
    client.delete(f"/api/weeks/{wid}/shopping/items/{lst['items'][0]['id']}")
    client.post("/api/shopping/next", json={"name": "Riz test", "none_left": True})
    assert [i["origin"] for i in client.post(f"/api/weeks/{wid}/shopping").json()["items"]] == ["notepad"]


def with_photo(client, name, data=JPEG, media="image/jpeg", **params):
    params = {"name": name, **params}
    return client.post("/api/ideas/photo", params=params, content=data, headers={"content-type": media})


def test_R_IDEA_01_an_idea_with_its_photo(client, app):
    r = with_photo(client, "Tarte test", note="chez Camille")
    assert r.status_code == 200, r.text
    idea = r.json()
    assert (idea["name"], idea["note"], idea["recipe_id"]) == ("Tarte test", "chez Camille", None)
    assert client.get(idea["photo_url"]).content == JPEG
    assert client.get("/api/ideas").json() == [idea]
    assert client.delete(f"/api/ideas/{idea['id']}").is_success
    assert files(app) == []
    assert with_photo(client, "Tarte test", b"not a picture").status_code == 415
    assert client.get("/api/ideas").json() == []  # all or nothing


def test_R_IMPORT_03_a_recipe_read_on_a_photo(client, box):
    idea = with_photo(client, "Tarte test", PNG, "image/png").json()
    r = client.post(f"/api/ideas/{idea['id']}/recipe")
    assert r.status_code == 200, r.text
    assert (r.json()["name"], r.json()["status"], r.json()["origin"]) == ("Tarte test (lue)", "discovery", "import")
    assert box.llm.images == [PNG] and box.llm.calls[-1][0] == "photo_to_recipe"
    assert client.get("/api/ideas").json()[0]["recipe_id"] == r.json()["id"]


def test_R_IMPORT_03_a_photo_that_cannot_be_read_stays_in_the_ideas(client, box):
    idea = with_photo(client, "Tarte test").json()
    box.llm.unreadable = True
    r = client.post(f"/api/ideas/{idea['id']}/recipe")
    assert (r.status_code, r.json()["detail"]) == (422, "no recipe found on this photo")

    class Blind(FakeLLM):
        def structured(self, **kw):
            raise LLMError("photo_to_recipe: HTTP 404 no endpoint found that support image input")

    box.llm = Blind()
    assert client.post(f"/api/ideas/{idea['id']}/recipe").status_code == 502
    assert client.get("/api/ideas").json() == [idea]
    assert client.get("/api/recipes").json() == []


def test_R_IMPORT_03_the_photo_reaches_every_kind_of_ai(monkeypatch):
    seen = {}
    answer = CritiqueOut(ok=True, remarks=[])

    def post(url, headers, json, timeout, verify):  # noqa: A002
        seen["openai"] = json["messages"][1]["content"]
        body = {"choices": [{"message": {"content": answer.model_dump_json()}}]}
        return httpx.Response(200, json=body, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", post)
    ask = {"task": "t", "system": "s", "payload": {"a": 1}, "schema": CritiqueOut, "images": [PNG]}
    OpenAICompatibleLLM("https://api.example.test/v1", "k", "m").structured(**ask)
    text, picture = seen["openai"]
    assert text["type"] == "text" and picture["image_url"]["url"].startswith("data:image/png;base64,iVBOR")

    claude = ClaudeLLM("claude-test", "k")

    def parse(**kw):
        seen["claude"] = kw["messages"][0]["content"]
        usage = type("U", (), {"input_tokens": 1, "output_tokens": 1})
        return type("R", (), {"usage": usage, "stop_reason": "end_turn", "parsed_output": answer})

    monkeypatch.setattr(claude.client.beta.messages, "parse", parse)
    claude.structured(**ask)
    picture, text = seen["claude"]
    assert picture["source"]["media_type"] == "image/png" and picture["source"]["data"].startswith("iVBOR")
    assert text["type"] == "text"
    claude.structured(**{**ask, "images": []})
    assert isinstance(seen["claude"], str)  # as before without a picture


def test_R_OFF_01_what_a_phone_sends_again_is_there_once(client):
    wid = client.post("/api/weeks/by-date/2026-12-22").json()["id"]
    url = f"/api/weeks/{wid}/shopping/items"
    for _ in range(2):
        lst = client.post(url, json={"name": "Piles test", "once": True}).json()
        client.post("/api/ideas", json={"name": "Tarte test", "once": True})
        with_photo(client, "Photo test", once=True)
    assert [i["name"] for i in lst["items"]] == ["Piles test"]
    assert [i["name"] for i in client.get("/api/ideas").json()] == ["Photo test", "Tarte test"]
    # Without « once », nothing changes: two lines of the same name are two lines.
    assert len(client.post(url, json={"name": "Piles test"}).json()["items"]) == 2
