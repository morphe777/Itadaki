import time

from itadaki.domain.checker import CheckContext
from itadaki.engine import websearch
from itadaki.engine.fake import FakeLLM
from itadaki.engine.graph import EngineInput, run_engine
from itadaki.engine.schemas import MenuItemOut, MenuOut
from itadaki.engine.websearch import WebResult


def make_input(count=3, max_iterations=3, new_count=1, **kw):
    candidates = {
        1: {"id": 1, "name": "Curry", "ingredients": ["Poulet"], "equipment": [], "status": "validated", "tags": []},
        2: {"id": 2, "name": "Hachis", "ingredients": ["Boeuf"], "equipment": [], "status": "validated", "tags": []},
        3: {"id": 3, "name": "Quiche", "ingredients": ["Oeuf"], "equipment": [], "status": "validated", "tags": []},
    }
    payload = {"candidates": list(candidates.values()), "new_count": new_count, "already_planned": []}
    return EngineInput(
        payload=payload,
        candidates=candidates,
        components=kw.pop("components", {}),
        check_ctx=CheckContext(excluded_terms=kw.pop("excluded", []), equipment=[]),
        count=count,
        bonus_count=1,
        max_iterations=max_iterations,
        prompts={},
        **kw,
    )


def test_menu_accepted_first_time():
    llm = FakeLLM()
    res = run_engine(make_input(), llm)
    assert res.iterations == 1 and res.remarks == []
    assert [i.kind for i in res.menu.items] == ["known", "known", "new"]
    assert len(res.menu.bonus) == 1
    tasks = [t for t, _ in llm.calls]
    assert tasks.count("nutritionist") == 1 and tasks.count("red_team") == 1


def test_critic_rejection_loops_back_with_remarks():
    llm = FakeLLM(rejections={"nutritionist": 1})
    res = run_engine(make_input(), llm)
    assert res.iterations == 2 and res.remarks == []
    second_generation = [p for t, p in llm.calls if t == "generator"][1]
    assert second_generation["remarks"] == ["nutritionist: trop de féculents"]


def test_limit_reached_returns_best_menu_with_remarks():
    llm = FakeLLM(rejections={"red_team": 99})
    res = run_engine(make_input(max_iterations=2), llm)
    assert res.iterations == 2
    assert res.remarks == ["red_team: trop de féculents"]


def test_checker_is_deterministic_and_blocks_excluded():
    llm = FakeLLM()
    res = run_engine(make_input(excluded=["poulet"], max_iterations=1), llm)
    assert any("poulet" in r for r in res.remarks)


class PlateLLM(FakeLLM):
    def _menu(self, payload):
        item = MenuItemOut(kind="plate", recipe_id=None, component_ids=[10, 11], new_recipe=None, reason="")
        return MenuOut(items=[item], bonus=[])


def test_R_CHK_06_plate_needs_protein_starch_vegetable():
    comps = {
        10: {"id": 10, "name": "Falafels", "category": "protein", "ingredients": [], "equipment": []},
        11: {"id": 11, "name": "Riz", "category": "starch", "ingredients": [], "equipment": []},
    }
    res = run_engine(make_input(count=1, max_iterations=1, components=comps), PlateLLM())
    assert any("Falafels + Riz" in r for r in res.remarks)


def test_unknown_recipe_reference_is_a_remark():
    class Bad(FakeLLM):
        def _menu(self, payload):
            return MenuOut(
                items=[MenuItemOut(kind="known", recipe_id=99, component_ids=[], new_recipe=None, reason="")], bonus=[]
            )

    res = run_engine(make_input(count=1, max_iterations=1), Bad())
    assert any("99" in r for r in res.remarks)


def test_web_search_failure_does_not_stop_the_engine():
    def broken(q):
        raise RuntimeError("down")

    res = run_engine(make_input(search=broken, queries=["x"]), FakeLLM())
    assert res.remarks == []


class SlowLLM(FakeLLM):
    """Each critic takes 0.4 s: run one after the other, a turn would take 0.8 s."""

    def structured(self, *, task, system, payload, schema, web_search=False):
        if task in ("nutritionist", "red_team"):
            time.sleep(0.4)
        return super().structured(task=task, system=system, payload=payload, schema=schema, web_search=web_search)


def test_R_ENG_01_both_critics_run_at_the_same_time():
    started = time.monotonic()
    run_engine(make_input(max_iterations=1), SlowLLM())
    assert time.monotonic() - started < 0.7


def test_R_ENG_01_web_searches_run_at_the_same_time():
    def slow_search(q):
        time.sleep(0.3)
        return [WebResult(q, f"https://r.example.test/{q}", "")]

    started = time.monotonic()
    run_engine(make_input(search=slow_search, queries=["a", "b", "c"]), FakeLLM())
    assert time.monotonic() - started < 0.6


def test_R_ENG_02_each_step_is_reported():
    steps: list[tuple[str, int]] = []
    run_engine(make_input(on_step=lambda s, n: steps.append((s, n))), FakeLLM(rejections={"red_team": 1}))
    assert steps == [("search", 0), ("generate", 1), ("check", 1), ("generate", 2), ("check", 2)]


def test_R_SEARCH_01_providers_are_queried_at_the_same_time():
    def slow(q):
        time.sleep(0.3)
        return [WebResult("t", f"https://r.example.test/{id(slow)}", "s")]

    started = time.monotonic()
    websearch.combined([slow, slow, slow])("q")
    assert time.monotonic() - started < 0.6
