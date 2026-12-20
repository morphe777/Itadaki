"""Menu engine (LangGraph): compose (AI) → check (code) → critics (two AI at the same time) → back to compose for the
flagged meals only, until OK or the turn limit → finish (code).

The AI chooses dishes in a list prepared by code; it writes no recipe and never goes on the internet (R-MENU-06). The
rules are deterministic code (domain/menu.py); a menu that breaks a blocking rule goes back at once, without paying
for the critics.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph

from itadaki.domain import menu as rules
from itadaki.domain.menu import Brief, Choice, Menu, Remark
from itadaki.engine.llm import LLM
from itadaki.engine.prompts import prompt
from itadaki.engine.schemas import ChefOut, MenuCritiqueOut

log = logging.getLogger("itadaki.engine")
CRITICS = ("nutritionist", "red_team")


@dataclass
class EngineInput:
    brief: Brief
    payload: dict[str, Any]  # what every AI sees: constraints, season, locked meals
    meals: dict[int, dict[str, Any]]  # by position: what the AI sees of a meal to fill
    dishes: list[dict[str, Any]]  # the list of dishes, for the chef only
    components: list[dict[str, Any]]
    bonus_count: int
    max_iterations: int
    prompts: dict[str, str]
    dropped: list[dict[str, str]] = field(default_factory=list)  # forbidden dishes left out, with the reason
    # R-ENG-02: called at each step (« compose », « check », « critique ») with the turn number, for the progress.
    on_step: Callable[[str, int], None] | None = None


@dataclass
class EngineResult:
    menu: Menu
    bonus: list[str]  # refs of the other ideas
    remarks: list[Remark]
    iterations: int
    turns: list[dict[str, Any]]  # R-MENU-07: menu and remarks of each turn
    reviewed: bool = True  # R-MENU-12: the critics read this very menu


class State(TypedDict, total=False):
    menu: Menu
    bonus: list[str]
    remarks: list[Remark]
    iteration: int
    best: Menu
    best_remarks: list[Remark]
    turns: list[dict[str, Any]]


def describe(b: Brief, menu: Menu, meals: dict[int, dict[str, Any]]) -> list[dict[str, Any]]:
    """Readable menu for the critics: every meal to fill, with its dish."""
    out = []
    for m in b.meals:
        c = menu.get(m.position)
        s = rules.served(b, c) if c else None
        dish = None
        if s is not None:
            dish = {
                "name": s.name,
                "kind": s.kind,
                "ingredients": s.dish.ingredients,
                "minutes": s.minutes,
                "effort": s.effort,
                "starch": s.starch,
                "protein": s.protein,
            }
        out.append({**meals[m.position], "dish": dish})
    return out


def critics(llm: LLM, prompts: dict[str, str], payload: dict[str, Any], menu: list[dict[str, Any]]) -> list[Remark]:
    """The nutritionist and the red team read a menu (describe), at the same time (R-ENG-01)."""
    positions = {m["slot"] for m in menu}

    def one(key: str) -> list[Remark]:
        out = llm.structured(
            task=key, system=prompt(prompts, key), payload={**payload, "menu": menu}, schema=MenuCritiqueOut
        )
        found = [] if out.ok else out.remarks
        return [
            Remark(
                r.slot if r.slot in positions else None,
                r.text.replace("**", ""),
                by=key,
                short=r.short.strip(),
                detail=r.text,
            )
            for r in found
        ]

    with ThreadPoolExecutor(max_workers=len(CRITICS)) as pool:
        return [r for remarks in pool.map(one, CRITICS) for r in remarks]


def build_graph(inp: EngineInput, llm: LLM) -> Any:
    b = inp.brief
    positions = {m.position for m in b.meals}

    def step(name: str, turn: int) -> None:
        if inp.on_step is not None:
            inp.on_step(name, turn)

    def compose(state: State) -> State:
        turn = state.get("iteration", 0) + 1
        step("compose", turn)
        menu, remarks = state.get("menu", {}), state.get("remarks", [])
        flagged = {r.position for r in remarks if r.position is not None} if turn > 1 else positions
        meals = []
        for m in b.meals:
            if m.position not in flagged:
                continue
            entry = dict(inp.meals[m.position])
            if turn > 1:
                old = rules.served(b, menu[m.position]) if m.position in menu else None
                entry["refused"] = old.name if old else None
                entry["remarks"] = [r.text for r in remarks if r.position == m.position]
            meals.append(entry)
        payload = {
            **inp.payload,
            "meals": meals,
            # R-MENU-01: the other dishes of this menu are locked while these ones are corrected
            "kept": [e for e in describe(b, menu, inp.meals) if e["slot"] not in flagged] if turn > 1 else [],
            "dishes": inp.dishes,
            "components": inp.components,
            "share": {"discoveries": b.new_wanted, "plates": b.plates_wanted},
            "spare_count": inp.bonus_count if turn == 1 else 0,
        }
        out = llm.structured(task="chef", system=prompt(inp.prompts, "chef"), payload=payload, schema=ChefOut)
        new = dict(menu)
        for c in out.meals:
            if c.slot in flagged:  # any other meal is locked, whatever the AI says
                new[c.slot] = Choice("" if c.components else c.dish, tuple(c.components), c.reason)
        update: State = {"menu": new, "iteration": turn}
        if turn == 1:
            update["bonus"] = out.spare
        return update

    def check(state: State) -> State:
        step("check", state["iteration"])
        return {"remarks": rules.review(b, state["menu"])}

    def critique(state: State) -> State:
        step("critique", state["iteration"])
        found = critics(llm, inp.prompts, inp.payload, describe(b, state["menu"], inp.meals))
        return {"remarks": [*state["remarks"], *found]}

    def decide(state: State) -> State:
        remarks = state["remarks"]
        turn = {
            "menu": [
                {
                    "slot": m.position,
                    "dish": s.name if (c := state["menu"].get(m.position)) and (s := rules.served(b, c)) else "",
                }
                for m in b.meals
            ],
            "remarks": [{"slot": r.position, "text": r.text, "blocking": r.blocking, "by": r.by} for r in remarks],
        }
        update: State = {"turns": [*state.get("turns", []), turn]}
        if "best" not in state or rules.score(remarks) < rules.score(state["best_remarks"]):
            update["best"], update["best_remarks"] = state["menu"], remarks
        log.info("engine_iteration", extra={"iteration": state["iteration"], "remarks": len(remarks)})
        return update

    def after_check(state: State) -> str:
        return "decide" if any(r.blocking for r in state["remarks"]) else "critique"

    def after_decide(state: State) -> str:
        to_fix = any(r.position is not None for r in state["remarks"])
        return "compose" if to_fix and state["iteration"] < inp.max_iterations else END

    g: Any = StateGraph(State)
    for node in (compose, check, critique, decide):
        g.add_node(node.__name__, node)
    g.add_edge(START, "compose")
    g.add_edge("compose", "check")
    g.add_conditional_edges("check", after_check, ["critique", "decide"])
    g.add_edge("critique", "decide")
    g.add_conditional_edges("decide", after_decide, ["compose", END])
    return g.compile()


def run_engine(inp: EngineInput, llm: LLM) -> EngineResult:
    final = build_graph(inp, llm).invoke({}, {"recursion_limit": 10 + inp.max_iterations * 5})
    # When the limit is reached, the best menu is taken; code then replaces what may not be served (R-MENU-05).
    menu, notes = rules.finish(inp.brief, final["best"])
    changed = {n.position for n in notes}
    left = [r for r in final["best_remarks"] if not r.blocking and r.position not in changed]
    used = {c.ref for c in menu.values() if c.ref}
    bonus = [ref for ref in dict.fromkeys(final.get("bonus", [])) if ref in inp.brief.options and ref not in used]
    # The critics never read a menu that breaks a blocking rule; the one kept is then changed by code.
    reviewed = not any(r.blocking for r in final["best_remarks"])
    return EngineResult(menu, bonus[: inp.bonus_count], [*notes, *left], final["iteration"], final["turns"], reviewed)
