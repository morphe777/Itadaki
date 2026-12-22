"""Menu engine (R-MENU-01..07, R-ENG-01, R-ENG-02): the AI chooses, code decides."""

import time
from datetime import date, timedelta

import pytest

from itadaki.domain import menu
from itadaki.domain.checker import CheckContext
from itadaki.engine import websearch
from itadaki.engine.fake import FakeLLM
from itadaki.engine.graph import EngineInput, run_engine
from itadaki.engine.schemas import ChefOut, ChoiceOut, MenuCritiqueOut, SlotRemarkOut
from itadaki.engine.websearch import WebResult

MONDAY = date(2026, 12, 28)


def meal(position, limit=None):
    return menu.Meal(position, MONDAY + timedelta(days=position // 2), f"meal {position}", limit)


def known(n, name, **kw):
    return menu.Option(f"r{n}", "known", name, **kw)


def new(n, name, **kw):
    return menu.Option(f"d{n}", "new", name, **kw)


PIECES = [
    menu.Piece(10, "Poulet rôti", "protein", ("Poulet",), minutes=40, protein="poultry"),
    menu.Piece(11, "Riz nature", "starch", ("Riz",), minutes=15, starch="rice"),
    menu.Piece(12, "Poireaux", "vegetable", ("Poireaux",), minutes=20),
    menu.Piece(13, "Tofu grillé", "protein", ("Tofu",), minutes=10, protein="tofu"),
    menu.Piece(14, "Tomates", "vegetable", ("Tomates",), minutes=5),
]


def brief(count=3, options=None, pieces=(), excluded=(), **kw):
    options = options or [known(1, "Curry"), known(2, "Hachis"), known(3, "Quiche"), known(4, "Soupe"), new(1, "Bibim")]
    meals = kw.pop("meals", [meal(i) for i in range(count)])
    return menu.Brief(
        meals=meals,
        options={o.ref: o for o in options},
        pieces={p.id: p for p in pieces},
        check=CheckContext(excluded_terms=list(excluded), equipment=[]),
        **kw,
    )


def make_input(b=None, max_iterations=3, **kw):
    b = b or brief()
    return EngineInput(
        brief=b,
        payload={"locked": [], "rules": {}},
        meals={m.position: {"slot": m.position, "meal": m.label, "max_minutes": m.max_minutes} for m in b.meals},
        dishes=[{"ref": o.ref, "kind": o.kind, "name": o.name, "minutes": o.minutes} for o in b.options.values()],
        components=[{"id": p.id, "name": p.name, "category": p.category} for p in b.pieces.values()],
        max_iterations=max_iterations,
        prompts={},
        **kw,
    )


def names(b, result):
    return [menu.served(b, result.menu[m.position]).name for m in b.meals if m.position in result.menu]


class Chef(FakeLLM):
    """Gives these menus, one per turn, the last one again and again."""

    def __init__(self, *turns, **kw):
        super().__init__(**kw)
        self.turns = list(turns)

    def _menu(self, payload):
        turn = self.turns.pop(0) if len(self.turns) > 1 else self.turns[0]
        return ChefOut(
            meals=[
                ChoiceOut(slot=p, components=c) if isinstance(c, list) else ChoiceOut(slot=p, dish=c)
                for p, c in turn.items()
            ]
        )


def test_menu_accepted_first_time():
    llm, b = FakeLLM(), brief(new_max=1)
    res = run_engine(make_input(b), llm)
    assert res.iterations == 1 and res.remarks == []
    assert names(b, res) == ["Curry", "Hachis", "Bibim"]
    assert [t for t, _ in llm.calls].count("nutritionist") == 1


def test_critic_rejection_changes_only_the_flagged_meal():
    llm, b = FakeLLM(rejections={"nutritionist": 1}), brief()
    res = run_engine(make_input(b), llm)
    assert res.iterations == 2 and res.remarks == []
    second = [p for t, p in llm.calls if t == "chef"][1]
    assert [(m["slot"], m["refused"], m["remarks"]) for m in second["meals"]] == [
        (0, "Curry", ["nutritionist: trop de féculents"])
    ]
    assert [k["dish"]["name"] for k in second["kept"]] == ["Hachis", "Quiche"]
    assert names(b, res) == ["Soupe", "Hachis", "Quiche"]


def test_the_chef_cannot_change_a_meal_that_is_not_flagged():
    chef = Chef({0: "r1", 1: "r2", 2: "r3"}, {0: "r4", 1: "r4", 2: "d1"}, rejections={"red_team": 1})
    b = brief()
    assert names(b, run_engine(make_input(b), chef)) == ["Soupe", "Hachis", "Quiche"]


def test_limit_reached_returns_best_menu_with_remarks():
    res = run_engine(make_input(max_iterations=2), FakeLLM(rejections={"red_team": 99}))
    assert res.iterations == 2
    assert [(r.position, r.text) for r in res.remarks] == [(0, "red_team: trop de féculents")]


def test_a_remark_on_the_whole_week_is_shown_without_another_turn():
    class Whole(FakeLLM):
        def structured(self, *, task, **kw):
            if task == "red_team":
                return MenuCritiqueOut(ok=False, remarks=[SlotRemarkOut(slot=None, text="cher")])
            return super().structured(task=task, **kw)

    res = run_engine(make_input(), Whole())
    assert res.iterations == 1 and [(r.position, r.text) for r in res.remarks] == [(None, "cher")]


def test_R_MENU_03_a_broken_blocking_rule_never_pays_for_the_critics():
    chef = Chef({0: "r1", 1: "r1", 2: "r99"})
    b = brief()
    res = run_engine(make_input(b, max_iterations=2), chef)
    assert {t for t, _ in chef.calls} == {"chef"}
    assert menu.blocking(b, res.menu) == []  # R-MENU-05: replaced by code
    assert len(set(names(b, res))) == 3


def test_R_CHK_06_plate_needs_protein_starch_vegetable():
    b = brief(1, pieces=PIECES)
    texts = [r.text for r in menu.blocking(b, {0: menu.Choice(component_ids=(10, 11))})]
    assert len(texts) == 1 and "Poulet rôti + Riz nature" in texts[0]
    assert menu.blocking(b, {0: menu.Choice(component_ids=(10, 11, 12))}) == []


def test_R_CHK_06_the_engine_chooses_the_number_of_vegetables():
    b = brief(2, pieces=[*PIECES, menu.Piece(15, "Riz noir", "starch"), menu.Piece(16, "Navets", "vegetable")])
    res = run_engine(make_input(b), Chef({0: [10, 11, 12, 16], 1: [13, 15, 14]}))
    assert [len(res.menu[p].component_ids) for p in (0, 1)] == [4, 3]  # kept as chosen
    assert len(menu.blocking(b, {0: menu.Choice(component_ids=(10, 11, 12, 12)), 1: menu.Choice("r1")})) == 1


def test_R_MENU_03_time_exclusion_and_duplicate_are_blocking():
    b = brief(
        meals=[meal(0, 30), meal(1), meal(2)],
        options=[known(1, "Rôti", minutes=90), known(2, "Satay", ingredients=("Cacahuètes",)), known(3, "Curry")],
        excluded=["cacahuète"],
        locked=[menu.Locked(5, "Curry")],
    )
    remarks = menu.blocking(b, {0: menu.Choice("r1"), 1: menu.Choice("r2"), 2: menu.Choice("r3")})
    assert [r.position for r in remarks] == [0, 1, 2] and all(r.blocking for r in remarks)


def test_R_MENU_04_starch_protein_and_row_count_the_locked_meals():
    rice = [known(i, f"Riz {i}", starch="rice", protein="fish") for i in (1, 2)]
    rules = menu.Rules(starch_per_week=2, protein_per_week=2)
    b = brief(meals=[meal(1), meal(4)], options=rice, locked=[menu.Locked(0, "Sushi", "rice", "fish")], rules=rules)
    found = [(r.position, r.text) for r in menu.wishes(b, {1: menu.Choice("r1"), 4: menu.Choice("r2")})]
    assert [p for p, _ in found] == [4, 4, 1, 4]  # third rice, third fish, rice after rice twice
    assert "riz" in found[0][1] and "poisson" in found[1][1]
    off = menu.Rules(0, 0, 0, False, False)
    b.rules = off
    assert menu.wishes(b, {1: menu.Choice("r1"), 4: menu.Choice("r2")}) == []


def test_R_MENU_04_season_recent_and_component():
    b = brief(
        meals=[meal(0), meal(2), meal(4)],
        options=[known(1, "Curry", recent=True)],
        pieces=PIECES,
        plates_wanted=2,
        new_plates_max=2,
        rules=menu.Rules(no_starch_in_a_row=False),
    )
    chosen = {
        0: menu.Choice("r1"),
        2: menu.Choice(component_ids=(10, 11, 14)),
        4: menu.Choice(component_ids=(10, 11, 12)),
    }
    found = [(r.position, r.text) for r in menu.wishes(b, chosen)]
    assert [p for p, _ in found] == [0, 2, 4]
    assert "servi il y a peu" in found[0][1] and "Tomates" in found[1][1] and "Poulet rôti" in found[2][1]


@pytest.mark.parametrize(
    ("args", "expected"),
    [
        # meals, known, new, new_left, plates, known_plates, new_plates_left -> new_max, plates, new_plates_max
        ((10, 40, 30, 2, None, 6, 2), (2, None, 2)),  # the normal week: the AI chooses the plates
        ((10, 40, 30, 2, 5, 6, 2), (2, 5, 2)),  # half of plates asked
        ((10, 40, 30, 2, 5, 1, 2), (2, 5, 4)),  # one known plate only: the others are new
        ((10, 40, 30, 2, None, 0, 2), (2, None, 10)),  # no known plate: they are all new
        ((10, 1, 30, 2, 5, 6, 2), (4, 5, 2)),  # few known recipes: more discoveries
        ((10, 0, 2, 2, 5, 6, 2), (2, 8, 5)),  # then more plates
        ((10, 4, 3, 2, 5, 0, None), (3, 0, 0)),  # no plate can be composed
        ((1, 40, 30, 0, None, 3, 0), (0, None, 0)),
    ],
)
def test_R_MENU_02_shares(args, expected):
    s = menu.shares(*args)
    assert (s.new_max, s.plates, s.new_plates_max) == expected


def test_R_MENU_02_too_many_discoveries_or_new_plates_are_remarked():
    known_plate = {"p1": (10, 11, 12)}
    options = [new(i, f"N{i}") for i in range(1, 4)]
    b = brief(4, options, PIECES, new_max=1, plates=known_plate, new_plates_max=0)
    chosen = {
        0: menu.Choice("d1"),
        1: menu.Choice("d2"),
        2: menu.Choice(component_ids=(12, 10, 11)),  # known, whatever the order
        3: menu.Choice(component_ids=(13, 11, 12)),
    }
    found = [(r.position, r.short) for r in menu._share_remarks(b, menu._dishes(b, chosen))]
    assert found == [(1, "Trop de découvertes"), (3, "Trop d'assiettes nouvelles")]
    b.plates_wanted = 1
    assert (3, "Trop d'assiettes composées") in [(r.position, r.short) for r in menu.wishes(b, chosen)]


def test_R_MENU_04_a_plate_served_recently_is_remarked():
    b = brief(1, pieces=PIECES, recent_plates={(10, 11, 12)}, rules=menu.Rules(in_season=False))
    found = menu.wishes(b, {0: menu.Choice(component_ids=(12, 11, 10))})
    assert len(found) == 1 and "servi il y a peu" in found[0].text


def test_R_RATE_01_to_make_again_comes_before_to_improve():
    options = [known(1, "Moyen", ingredients=("x",)), known(2, "Super", ingredients=("x",), again=True)]
    assert [o.name for o in menu.shortlist(options, [meal(0)], 5)] == ["Super", "Moyen"]


def test_R_MENU_02_shortlist_keeps_dishes_for_the_short_meals():
    long = [known(i, f"Long {i}", ingredients=("x",), minutes=90) for i in range(20)]
    options = [known(90, "Servi", ingredients=("x",), recent=True, minutes=20), *long]
    chosen = menu.shortlist(options, [meal(0, 30), meal(1)], 5)
    assert [o.name for o in chosen] == ["Long 0", "Long 1", "Long 2", "Long 3", "Long 4", "Servi"]


def test_R_MENU_05_a_meal_nothing_fits_stays_empty_and_says_why():
    b = brief(meals=[meal(0, 10), meal(1)], options=[known(1, "Rôti", minutes=90), known(2, "Daube", minutes=90)])
    res = run_engine(make_input(b, max_iterations=1), Chef({0: "r1", 1: "r2"}))
    assert names(b, res) == ["Daube"]
    assert [(r.position, "10 min" in r.text) for r in res.remarks] == [(0, True)]


def weeks():
    """Ten reference weeks: many or few dishes, time limits, allergies, locked meals, single meal."""
    foods = ["rice", "pasta", "potato", "bread", ""]
    proteins = ["beef", "fish", "poultry", "egg", "tofu"]

    def stock(n, start=1):
        return [
            known(
                i, f"Plat {i}", minutes=15 + 10 * (i % 8), starch=foods[i % 5], protein=proteins[i % 5],
                ingredients=("Cacahuètes",) if i % 7 == 0 else ("Poireaux",),
            )
            for i in range(start, start + n)
        ]  # fmt: skip

    finds = [new(i, f"Trouvé {i}", minutes=20 + i, ingredients=("Tomates",)) for i in range(1, 6)]
    allergy = ["cacahuète"]
    yield brief(14, stock(40), PIECES, allergy, new_max=2, plates_wanted=5)
    yield brief(14, stock(3), PIECES, allergy, new_max=2, plates_wanted=5)
    yield brief(14, stock(20) + finds, (), allergy, new_max=2)
    yield brief(5, stock(8) + finds, PIECES, meals=[meal(i, 25) for i in range(5)])
    yield brief(5, stock(8), PIECES, ["riz"], plates_wanted=5)
    yield brief(1, stock(2), (), allergy)
    yield brief(1, stock(1), PIECES, locked=[menu.Locked(3, "Plat 1")])
    yield brief(7, finds, PIECES, ["tomate"], plates_wanted=7)
    yield brief(3, stock(7, 7), (), allergy, locked=[menu.Locked(9, "Plat 8", "potato", "poultry")])
    yield brief(2, stock(1), (), ["poireau"])


class HostileChef(FakeLLM):
    """Always the worst answers: unknown dishes, the same dish everywhere, half plates, meals left out."""

    def __init__(self, turn=0):
        super().__init__()
        self.turn = turn

    def _menu(self, payload):
        self.turn += 1
        refs = [d["ref"] for d in payload["dishes"]] or ["r1"]
        kinds = [{"dish": "r999"}, {"dish": refs[0]}, {"components": [10, 11]}, {"components": [10, 999, 12]}, None]
        out = []
        for i, m in enumerate(payload["meals"]):
            bad = kinds[(i + self.turn) % 5]
            if bad is not None:
                out.append(ChoiceOut(slot=m["slot"], **bad))
        return ChefOut(meals=[*out, ChoiceOut(slot=77, dish=refs[0])])


@pytest.mark.parametrize("number", range(10))
@pytest.mark.parametrize("chef", [FakeLLM, HostileChef])
def test_R_MENU_05_no_blocking_rule_is_ever_broken(number, chef):
    b = list(weeks())[number]
    res = run_engine(make_input(b), chef())
    left = menu.blocking(b, res.menu)
    empty = {m.position for m in b.meals} - set(res.menu)
    assert {r.position for r in left} == empty  # nothing but empty meals
    assert empty <= {r.position for r in res.remarks}  # each one explained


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


def test_R_ENG_02_each_step_is_reported():
    steps: list[tuple[str, int]] = []
    run_engine(make_input(on_step=lambda s, n: steps.append((s, n))), FakeLLM(rejections={"red_team": 1}))
    turn = ["compose", "check", "critique"]
    assert steps == [(s, 1) for s in turn] + [(s, 2) for s in turn]


def test_R_MENU_07_each_turn_is_traced():
    res = run_engine(make_input(), FakeLLM(rejections={"red_team": 1}))
    assert [t["menu"][0]["dish"] for t in res.turns] == ["Curry", "Soupe"]
    assert res.turns[0]["remarks"] == [
        {"slot": 0, "text": "red_team: trop de féculents", "blocking": False, "by": "red_team"}
    ]


def test_R_SEARCH_01_providers_are_queried_at_the_same_time():
    def slow(q):
        time.sleep(0.3)
        return [WebResult("t", f"https://r.example.test/{id(slow)}", "s")]

    started = time.monotonic()
    websearch.combined([slow, slow, slow])("q")
    assert time.monotonic() - started < 0.6
