"""R-COOK-01: kitchen mode."""

from __future__ import annotations

import pytest

from itadaki.domain.kitchen import amount, read, regroup, scale_detail, scale_step, timer_names, timers
from tests.conftest import seed
from tests.test_api import configure, open_week


def test_R_COOK_01_timers_are_read_in_the_steps():
    assert timers("Laisser mijoter 20 à 30 minutes.") == [20]
    assert timers("Cuire 6 min, puis 2 min de repos.") == [6, 2]
    assert timers("Four 1 h 30, ou 2 heures à 150 °C.") == [90, 120]
    assert timers("Saler, poivrer.") == []
    assert timers("Cuire 10 min puis encore 10 min.") == [10, 10]  # two tasks
    assert timers("3 minutes") == [3]


def test_R_COOK_01_recipe_quantities_follow_the_guests(client):
    ids = seed(client)
    k = client.get(f"/api/recipes/{ids['Hachis test']}/kitchen", params={"guests": 2}).json()
    assert k["guests"] == 2 and k["title"] == "Hachis test"
    items = {i["name"]: i for i in k["sections"][0]["ingredients"]}
    # the units of the recipe are kept: the cook reads the recipe
    assert (items["Pomme de terre"]["quantity"], items["Pomme de terre"]["unit"]) == (0.5, "kg")
    # default: the servings of the recipe
    assert client.get(f"/api/recipes/{ids['Hachis test']}/kitchen").json()["guests"] == 4


def test_R_COOK_01_meal_starts_with_its_guests_and_can_change(client):
    ids = seed(client)
    configure(client, people=[{"name": "A"}, {"name": "B"}, {"name": "C"}])
    w = open_week(client)
    w = client.post(f"/api/weeks/{w['id']}/proposals", json={"recipe_id": ids["Hachis test"]}).json()
    slot = next(s for s in w["slots"] if s["covered"])
    client.patch(f"/api/weeks/{w['id']}/slots/{slot['id']}", json={"proposal_id": w["proposals"][0]["id"]})
    k = client.get(f"/api/weeks/{w['id']}/slots/{slot['id']}/kitchen").json()
    assert k["guests"] == 3
    potatoes = next(i for i in k["sections"][0]["ingredients"] if i["name"] == "Pomme de terre")
    assert potatoes["quantity"] == 0.75
    k = client.get(f"/api/weeks/{w['id']}/slots/{slot['id']}/kitchen", params={"guests": 4}).json()
    assert next(i for i in k["sections"][0]["ingredients"] if i["name"] == "Pomme de terre")["quantity"] == 1


def test_R_COOK_01_free_meal_has_nothing_to_cook(client):
    w = open_week(client)
    slot = w["slots"][0]
    assert client.get(f"/api/weeks/{w['id']}/slots/{slot['id']}/kitchen").status_code == 404


# ---------------------------------------------------------------- steps in Markdown (R-STEPS-02)

HACHIS = [
    ("Pomme de terre", 1000, "g", "pour la purée"),
    ("Beurre", 75, "g", "50 g purée, 25 g viande"),
    ("Gruyère râpé", 100, "g", ""),
    ("Bœuf haché", 500, "g", ""),
    ("Oignon", 1, "pièce", "haché"),
    ("Échalote", 1, "pièce", ""),
    ("Ail", 2, "gousse", ""),
    ("Carotte", 1, "pièce", ""),
    ("Huile d'olive", None, "", ""),
]
NAMES = [i[0] for i in HACHIS]
STEP_3 = (
    "Faire revenir la **carotte** 1 min dans 25 g de **beurre**, ajouter l'**oignon**, l'**ail** et l'**échalote**, "
    "laisser encore 1 min."
)
STEPS = [
    "## Préparer\nHacher l'**oignon**.",
    "Cuire les **pommes de terre** à l'eau salée environ 20 min.\n> Ou dans du lait, 2 min de moins",
    f"## Viande\n{STEP_3}",
    "Ajouter le **bœuf haché**, saler, poivrer et cuire 10 min en remuant.\n- Goûter\n- Repos 5 min",
]


def hachis(client):
    items = [{"name": n, "quantity": q, "unit": u, "detail": d} for n, q, u, d in HACHIS]
    r = client.post("/api/recipes", json={"name": "Hachis", "base_servings": 4, "ingredients": items, "steps": STEPS})
    assert r.status_code == 200, r.text
    return r.json()


def test_R_STEPS_02_one_line_is_one_step_and_what_goes_with_it_stays_with_it():
    typed = "## Un\n1. Couper.\n\n- fin\n> tip\n## Deux\nCuire.\nServir."
    out = ["## Un\nCouper.\n- fin\n> tip", "## Deux\nCuire.", "Servir."]
    assert regroup([typed]) == out
    assert regroup(typed.split("\n")) == out  # the form sends lines
    assert regroup(out) == out  # and what is saved never changes again
    assert regroup(["2 min de repos.", "Cuire à 1.5 bar"]) == ["2 min de repos.", "Cuire à 1.5 bar"]
    assert regroup(["- sans étape", "## Fin"]) == ["- sans étape", "## Fin"]


def test_R_STEPS_02_the_parts_the_marks_and_the_tips():
    steps = read(STEPS, NAMES)
    assert [(s["title"], s["part"]) for s in steps] == [
        ("Préparer", "Préparer"),
        ("", "Préparer"),
        ("Viande", "Viande"),
        ("", "Viande"),
    ]
    assert [x["kind"] for x in steps[3]["lines"]] == ["text", "bullet", "bullet"]
    assert steps[1]["lines"][1] == {"kind": "tip", "runs": [{"text": "Ou dans du lait, 2 min de moins", "mark": ""}]}
    assert [t["minutes"] for t in steps[1]["timers"]] == [20]  # nothing is started from a tip
    assert [t["minutes"] for t in steps[3]["timers"]] == [10, 5]
    runs = read(["Cuire **20 à 30 min** *doucement*, <b>non</b> **"], [])[0]["lines"][0]["runs"]
    assert runs == [
        {"text": "Cuire ", "mark": ""},
        {"text": "20 à 30 min", "mark": "", "minutes": 20},
        {"text": " ", "mark": ""},
        {"text": "doucement", "mark": "italic"},
        {"text": ", <b>non</b> **", "mark": ""},
    ]


@pytest.mark.parametrize("step", ["Cuire 6 min, puis 2 min de repos.", "Four 1 h 30, ou 2 heures à 150 °C.", "Saler."])
def test_R_STEPS_02_a_recipe_without_markdown_is_shown_as_before(step):
    (one,) = read([step], [])
    assert "".join(r["text"] for r in one["lines"][0]["runs"]) == step
    assert [t["minutes"] for t in one["timers"]] == timers(step)
    assert (one["title"], one["part"], one["uses"]) == ("", "", [])


def test_R_STEPS_02_the_steps_being_written_are_read_and_nothing_is_saved(client):
    body = {"text": "\n".join(STEPS), "ingredients": NAMES}
    out = client.post("/api/recipes/steps/read", json=body).json()
    assert out == read(STEPS, NAMES)
    assert client.get("/api/recipes").json() == []


def test_R_STEPS_02_a_saved_recipe_keeps_its_steps_whole(client):
    r = hachis(client)
    assert r["steps"] == STEPS
    del r["updated_at"]
    assert client.put(f"/api/recipes/{r['id']}", json=r).json()["steps"] == STEPS
    # typed in lines, it is the same recipe
    lines = "\n".join(STEPS).split("\n")
    assert client.put(f"/api/recipes/{r['id']}", json={**r, "steps": lines}).json()["steps"] == STEPS
    v = client.post(f"/api/recipes/{r['id']}/versions", json={}).json()
    assert v["steps"] == STEPS and v["step_changes"] == []


# ---------------------------------------------------------------- quantities, ingredients, timers


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("dans 25 g de **beurre**", "dans 38\u00a0g de **beurre**"),
        ("ajouter 0,5 l d'**eau**", "ajouter 0,8\u00a0l d'**eau**"),
        ("30 min par 500 g", "30 min par 500 g"),
        ("pour un poulet de 1,5 kg", "pour un poulet de 1,5 kg"),
        ("20 min à 180 °C de **four**", "20 min à 180 °C de **four**"),
    ],
)
def test_R_COOK_02_only_the_quantity_of_a_bold_ingredient_follows_the_guests(text, expected):
    assert scale_step(text, 6 / 4) == expected
    assert scale_step(text, 1) == text


def test_R_COOK_02_a_detail_follows_when_it_adds_up_to_the_quantity():
    assert scale_detail("50 g purée, 25 g viande", 75, "g", 1.5) == "75\u00a0g purée, 38\u00a0g viande"
    assert scale_detail("1,5 kg environ", 0.25, "pièce", 1.5) == "1,5 kg environ"
    assert scale_detail("50 g purée", 75, "g", 1.5) == "50 g purée"
    assert scale_detail("haché", None, "", 1.5) == "haché"


def test_R_COOK_02_amounts_are_rounded_only_when_the_guests_change():
    assert amount(112.5, "g", True) == "113\u00a0g"
    assert amount(1.5, "pièce", True) == "1,5\u00a0pièce"
    assert amount(3, "gousse", True) == "3\u00a0gousses"
    assert amount(0.375, "kg", True) == "0,4\u00a0kg"
    assert amount(0.25, "kg", False) == "0,25\u00a0kg"
    assert amount(2, "", False) == "2"
    assert amount(None, "g", True) == ""


def test_R_COOK_02_the_hachis_from_4_to_6_guests_and_back(client):
    r = hachis(client)
    url = f"/api/recipes/{r['id']}/kitchen"
    six = client.get(url, params={"guests": 6}).json()
    items = {i["name"]: i for i in six["sections"][0]["ingredients"]}
    assert [items[n]["amount"].replace("\u00a0", " ") for n in ("Pomme de terre", "Oignon", "Beurre", "Ail")] == [
        "1500 g",
        "1,5 pièce",
        "113 g",
        "3 gousses",
    ]
    assert items["Beurre"]["detail"].replace("\u00a0", " ") == "75 g purée, 38 g viande"
    assert "38\u00a0g de **beurre**" in six["sections"][0]["steps"][2]["text"]
    assert (six["guests"], six["planned"], six["grouped"]) == (6, 4, False)
    four = client.get(url).json()
    assert {i["name"]: i["detail"] for i in four["sections"][0]["ingredients"]}["Beurre"] == "50 g purée, 25 g viande"
    assert client.get(f"/api/recipes/{r['id']}").json()["steps"] == STEPS  # nothing is written


def test_R_COOK_03_the_ingredients_of_the_step_are_those_in_bold():
    used = [[NAMES[n] for n in s["uses"]] for s in read([*STEPS, "Parsemer de **gruyère**.", "Hacher le bœuf."], NAMES)]
    assert used == [
        ["Oignon"],
        ["Pomme de terre"],
        ["Beurre", "Oignon", "Échalote", "Ail", "Carotte"],
        ["Bœuf haché"],
        ["Gruyère râpé"],
        [],
    ]


@pytest.mark.parametrize(
    ("step", "names"),
    [
        ("Cuire les pommes de terre à l'eau salée environ 20 min.", ["Cuire les pommes de terre à l'eau salée"]),
        ("Ajouter le bœuf haché, saler, poivrer et cuire 10 min en remuant.", ["Bœuf haché : cuire en remuant"]),
        ("Passer 10 min au four très chaud, puis 2 min sous le gril.", ["Passer au four très chaud", "Sous le gril"]),
        (STEP_3, ["Faire revenir la carotte dans 25 g de beurre", "Oignon : laisser encore"]),
        ("Ajouter les carottes et le lait de coco, mijoter 15 min à couvert.", ["Carotte : mijoter à couvert"]),
        (
            "Cuire au four 1 h 15 à 190 °C pour un poulet de 1,5 kg",
            ["Cuire au four à 190 °C pour un poulet de 1,5 kg"],
        ),
        ("Couvrir et mijoter 50 min à feu doux.", ["Mijoter à feu doux"]),
        ("Passer au four (20 min).", ["Passer au four"]),
        ("20 min", ["20 min"]),
    ],
)
def test_R_COOK_04_a_timer_says_what_it_is_for(step, names):
    assert timer_names(step, NAMES) == names


def test_R_COOK_04_two_equal_durations_are_two_timers(client):
    r = hachis(client)
    step = client.get(f"/api/recipes/{r['id']}/kitchen").json()["sections"][0]["steps"][2]
    assert [t["minutes"] for t in step["timers"]] == [1, 1]
    assert len({t["name"] for t in step["timers"]}) == 2


def test_R_COOK_03_a_plate_is_grouped_by_component(client):
    body = {
        "name": "Cordon bleu",
        "category": "protein",
        "preparation": "Cuire au four 14 min à 210 °C.\n- Retourner",
        "ingredients": [{"name": "Cordon bleu", "quantity_per_person": 1, "unit": "pièce"}],
    }
    a = client.post("/api/components", json=body).json()
    b = client.post(
        "/api/components", json={**body, "name": "Haricots verts", "category": "vegetable", "preparation": "Chauffer."}
    ).json()
    w = open_week(client)
    w = client.post(f"/api/weeks/{w['id']}/proposals", json={"component_ids": [a["id"], b["id"]]}).json()
    slot = next(s for s in w["slots"] if s["covered"])
    url = f"/api/weeks/{w['id']}/slots/{slot['id']}"
    client.patch(url, json={"proposal_id": w["proposals"][-1]["id"], "guests": 3})
    k = client.get(f"{url}/kitchen", params={"guests": 4}).json()
    assert (k["grouped"], k["planned"], k["guests"]) == (True, 3, 4)
    assert [s["title"] for s in k["sections"]] == ["Cordon bleu", "Haricots verts"]
    assert k["sections"][0]["ingredients"][0]["amount"] == "4\u00a0pièces"
    assert len(k["sections"][0]["steps"]) == 1  # the bullet goes with its step
