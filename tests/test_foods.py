"""Main starch, main protein and seasons, read in the ingredients (R-FOOD-01, R-SEASON-01)."""

from __future__ import annotations

import pytest

from itadaki.domain import season
from itadaki.domain.foods import protein_of, starch_of


@pytest.mark.parametrize(
    ("items", "starch", "protein"),
    [
        ([("Riz", 300, "g"), ("Poulet", 600, "g"), ("Œuf", 4, "pièce")], "rice", "poultry"),
        ([("Pâte de curry", 30, "g"), ("Vinaigre de riz", 2, "cl"), ("Bouillon de poulet", 1, "l")], "", ""),
        ([("Nouilles de riz", 250, "g"), ("Crevettes", 300, "g")], "noodles", "seafood"),
        ([("Pâtes", 500, "g"), ("Lardons", 200, "g"), ("Parmesan", 50, "g")], "pasta", "pork"),
        ([("Pommes de terre", 1, "kg"), ("Bœuf haché", 500, "g"), ("Lait", 20, "cl")], "potato", "beef"),
        ([("Pois chiches", 400, "g"), ("Semoule", 250, "g")], "semolina", "pulses"),
        ([("Lentilles", 300, "g"), ("Carotte", 2, "pièce")], "pulses", "pulses"),
        ([("Œuf", 4, "pièce"), ("Fromage râpé", 100, "g")], "", "cheese"),
        ([("Raviolis", None, "")], "pasta", ""),
        ([("Sauce soja", 3, "cl"), ("Tofu ferme", 400, "g"), ("Farine de blé", 50, "g")], "", "tofu"),
        ([("Pâte feuilletée", 1, "pièce"), ("Poireau", 3, "pièce")], "bread", ""),
        ([], "", ""),
    ],
)
def test_R_FOOD_01_main_starch_and_protein(items, starch, protein):
    assert (starch_of(items), protein_of(items)) == (starch, protein)


def test_R_FOOD_01_the_value_set_by_hand_wins():
    items = [("Riz", 300, "g"), ("Poulet", 600, "g")]
    assert starch_of(items, "none") == "" and starch_of(items, "bread") == "bread"
    assert protein_of(items, "none") == "" and protein_of(items, "tofu") == "tofu"


def test_R_SEASON_01_fresh_vegetables_only():
    names = ["Courgettes", "Chou-fleur", "Haricots verts surgelés", "Tomates pelées en boîte", "Oignon", "Riz"]
    assert season.out_of_season(names, 12) == ["Courgettes"]
    assert season.out_of_season(names, 7) == ["Chou-fleur"]
    assert season.out_of_season(["Concentré de tomate", "Sauce tomate", "Tomate"], 1) == ["Tomate"]


def test_R_SEASON_01_every_month_has_a_season():
    assert [season.season_of(m) for m in (12, 3, 8, 11)] == ["winter", "spring", "summer", "autumn"]
    assert all(season.vegetables(m) for m in range(1, 13))
