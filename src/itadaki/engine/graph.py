"""Menu engine (LangGraph): collect → generate → 3 critics in parallel → loop until OK or the iteration limit.

No free discussion between agents: the generator proposes, the critics analyse, their remarks go back to
the generator. The constraint checker is deterministic code (D-03).
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph

from itadaki.domain.checker import CheckContext, Dish, check
from itadaki.engine.llm import LLM
from itadaki.engine.prompts import prompt
from itadaki.engine.schemas import CritiqueOut, MenuItemOut, MenuOut
from itadaki.engine.websearch import WebResult

log = logging.getLogger("itadaki.engine")

PLATE_RULE = {
    "fr": "L'assiette « {dish} » doit avoir une protéine, un féculent, un légume et au plus une sauce.",
    "en": "The plate “{dish}” needs one protein, one starch, one vegetable and at most one sauce.",
}
UNKNOWN_RULE = {
    "fr": "Le plat proposé fait référence à un élément inconnu ({ref}).",
    "en": "The proposed dish refers to an unknown item ({ref}).",
}


@dataclass
class EngineInput:
    payload: dict[str, Any]  # week context and constraints, sent to the AI
    candidates: dict[int, dict[str, Any]]  # known recipes by id: name, ingredients, equipment, status, tags
    components: dict[int, dict[str, Any]]  # components by id: name, category, ingredients, equipment
    check_ctx: CheckContext
    count: int
    bonus_count: int
    max_iterations: int
    prompts: dict[str, str]
    language: str = "fr"
    claude_web_search: bool = False  # R-SEARCH-02: Claude's own web search inside the generator call
    search: Callable[[str], list[WebResult]] | None = None  # R-SEARCH-01: every enabled search provider
    queries: list[str] = field(default_factory=list)
    # R-ENG-02: called at each step (« search », « generate », « check ») with the turn number, for the progress.
    on_step: Callable[[str, int], None] | None = None


@dataclass
class EngineResult:
    menu: MenuOut
    remarks: list[str]
    iterations: int


class State(TypedDict, total=False):
    web: list[dict[str, str]]
    menu: dict[str, Any]
    checker: list[str]
    nutritionist: list[str]
    red_team: list[str]
    remarks: list[str]
    iteration: int
    best: dict[str, Any]
    best_score: int
    best_remarks: list[str]


def resolve(item: MenuItemOut, inp: EngineInput) -> tuple[Dish | None, list[str]]:
    """Turn a proposed item into what the checker needs, or a remark if it points to nothing."""
    lang = inp.language
    if item.kind == "known":
        rec = inp.candidates.get(item.recipe_id or -1)
        if rec is None:
            return None, [UNKNOWN_RULE.get(lang, UNKNOWN_RULE["fr"]).format(ref=f"recipe {item.recipe_id}")]
        return Dish(rec["name"], rec["ingredients"], rec["equipment"], item.recipe_id, rec["status"]), []
    if item.kind == "plate":
        comps = [inp.components.get(i) for i in item.component_ids]
        if any(c is None for c in comps) or not comps:
            return None, [UNKNOWN_RULE.get(lang, UNKNOWN_RULE["fr"]).format(ref=f"components {item.component_ids}")]
        found = [c for c in comps if c is not None]
        label = " + ".join(c["name"] for c in found)
        cats = [c["category"] for c in found]
        remarks = []
        # R-CHK-06: a composed plate = one protein, one starch, one vegetable, optional sauce.
        if sorted(c for c in cats if c != "sauce") != ["protein", "starch", "vegetable"] or cats.count("sauce") > 1:
            remarks.append(PLATE_RULE.get(lang, PLATE_RULE["fr"]).format(dish=label))
        ingredients = [i for c in found for i in c["ingredients"]]
        equipment = sorted({e for c in found for e in c["equipment"]})
        return Dish(label, ingredients, equipment, None, "validated", tuple(sorted(item.component_ids))), remarks
    rec_out = item.new_recipe
    if rec_out is None:
        return None, [UNKNOWN_RULE.get(lang, UNKNOWN_RULE["fr"]).format(ref="new recipe without content")]
    return Dish(rec_out.name, [i.name for i in rec_out.ingredients], rec_out.equipment, None, "to_test"), []


def describe(menu: MenuOut, inp: EngineInput) -> list[dict[str, Any]]:
    """Readable menu for the AI critics."""
    out = []
    for item in menu.items:
        dish, _ = resolve(item, inp)
        if dish is not None:
            out.append({"dish": dish.label, "kind": item.kind, "ingredients": dish.ingredients})
    return out


def build_graph(inp: EngineInput, llm: LLM) -> Any:
    def step(name: str, turn: int) -> None:
        if inp.on_step is not None:
            inp.on_step(name, turn)

    def collect(state: State) -> State:
        step("search", 0)
        web: list[dict[str, str]] = []
        search = inp.search
        if search is not None and inp.queries:

            def one(q: str) -> list[WebResult]:
                try:
                    return search(q)
                except Exception as exc:  # the search is a help, not a requirement: go on without it
                    log.warning("web_search_failed", extra={"query": q, "error": str(exc)})
                    return []

            # R-ENG-01: every query at the same time; results kept in query order.
            with ThreadPoolExecutor(max_workers=len(inp.queries)) as pool:
                for results in pool.map(one, inp.queries):
                    web += [{"title": r.title, "url": r.url, "snippet": r.snippet} for r in results]
        return {"web": web, "iteration": 0, "remarks": []}

    def generate(state: State) -> State:
        turn = state.get("iteration", 0) + 1
        step("generate", turn)
        payload = {
            **inp.payload,
            "count": inp.count,
            "bonus_count": inp.bonus_count,
            "web": state.get("web", []),
            "remarks": state.get("remarks", []),
        }
        menu = llm.structured(
            task="generator",
            system=prompt(inp.prompts, "generator"),
            payload=payload,
            schema=MenuOut,
            web_search=inp.claude_web_search,
        )
        step("check", turn)  # the checker and both critics now run at the same time
        return {"menu": menu.model_dump(), "iteration": turn}

    def checker(state: State) -> State:
        menu = MenuOut.model_validate(state["menu"])
        dishes: list[Dish] = []
        remarks: list[str] = []
        for item in menu.items:
            dish, extra = resolve(item, inp)
            remarks += extra
            if dish is not None:
                dishes.append(dish)
        ctx = CheckContext(**{**inp.check_ctx.__dict__, "expected_count": inp.count})
        if len(dishes) != len(menu.items):  # unresolved items still count for the number of dishes
            dishes += [Dish(f"#{i}", [], [], None, "to_test") for i in range(len(menu.items) - len(dishes))]
        return {"checker": remarks + check(dishes, ctx, inp.language)}

    def critic(key: str) -> Callable[[State], State]:
        def run(state: State) -> State:
            menu = MenuOut.model_validate(state["menu"])
            out = llm.structured(
                task=key,
                system=prompt(inp.prompts, key),
                payload={**inp.payload, "menu": describe(menu, inp)},
                schema=CritiqueOut,
            )
            return {key: [] if out.ok else (out.remarks or ["?"])}  # type: ignore[misc]

        return run

    def decide(state: State) -> State:
        remarks = [*state.get("checker", []), *state.get("nutritionist", []), *state.get("red_team", [])]
        score = len(remarks)
        update: State = {"remarks": remarks}
        if "best" not in state or score < state.get("best_score", 10**6):
            update["best"] = state["menu"]
            update["best_score"] = score
            update["best_remarks"] = remarks
        log.info("engine_iteration", extra={"iteration": state.get("iteration"), "remarks": score})
        return update

    def route(state: State) -> str:
        if not state.get("remarks") or state.get("iteration", 0) >= inp.max_iterations:
            return END
        return "generate"

    g: Any = StateGraph(State)
    g.add_node("collect", collect)
    g.add_node("generate", generate)
    g.add_node("checker", checker)
    g.add_node("nutritionist", critic("nutritionist"))
    g.add_node("red_team", critic("red_team"))
    g.add_node("decide", decide)
    g.add_edge(START, "collect")
    g.add_edge("collect", "generate")
    for node in ("checker", "nutritionist", "red_team"):
        g.add_edge("generate", node)
    g.add_edge(["checker", "nutritionist", "red_team"], "decide")
    g.add_conditional_edges("decide", route, ["generate", END])
    return g.compile()


def run_engine(inp: EngineInput, llm: LLM) -> EngineResult:
    graph = build_graph(inp, llm)
    final = graph.invoke({}, {"recursion_limit": 10 + inp.max_iterations * 6})
    # When the limit is reached, the best menu (fewest remarks) is returned with its remarks, shown to the user.
    menu = MenuOut.model_validate(final["best"])
    return EngineResult(menu=menu, remarks=final.get("best_remarks", []), iterations=final.get("iteration", 0))
