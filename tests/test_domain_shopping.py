from itadaki.domain.shopping import Need, group, normalize_name, per_person, scale, to_base


def test_R_SHOP_01_scale_to_guests():
    assert scale(500, 3, 4) == 375
    assert scale(None, 3, 4) is None
    assert scale(100, 2, 0) == 200  # base servings 0 treated as 1


def test_R_SHOP_01_components_are_per_person():
    assert per_person(80, 3) == 240


def test_R_SHOP_02_mass_and_volume_conversions():
    assert to_base(1.5, "kg") == (1500, "g")
    assert to_base(25, "cl") == (250, "ml")
    assert to_base(1, "L") == (1000, "ml")
    assert to_base(2, " pièce ") == (2, "pièce")


def test_R_SHOP_02_grouping_sums_across_units():
    lines = group(
        [
            Need("Lait", 20, "cl", "Hachis"),
            Need("lait", 500, "ml", "Pâtes"),
            Need("Pomme de terre", 800, "g", "Hachis"),
            Need("Pomme de terre", 0.4, "kg", "Frites"),
            Need("Œuf", 2, "pièce", "Hachis"),
            Need("Oeuf", 3, "pièce", "Pâtes"),
        ]
    )
    by = {(normalize_name(x.name), x.unit): x for x in lines}
    assert by[("lait", "cl")].quantity == 70
    assert by[("lait", "cl")].meals == ["Hachis", "Pâtes"]
    assert by[("pomme de terre", "kg")].quantity == 1.2
    # Changed on request (18-12-2026): « Œuf » and « Oeuf » are the same ingredient, one line
    eggs = [x for x in lines if x.unit == "pièce"]
    assert len(eggs) == 1 and eggs[0].quantity == 5


def test_R_SHOP_02_one_line_per_ingredient_whatever_the_cut():
    """Bug 18-12-2026: « Carotte », « Carotte en julienne », « Carotte en fines lamelles » made 3 lines."""
    lines = group(
        [
            Need("Carotte", 0.5, "pièce", "Hachis"),
            Need("Carotte en julienne", 1, "", "Yakisoba"),
            Need("Carotte en fines lamelles", 0.5, "pièce(s)", "Japchae"),
            Need("carottes", None, "", "Wok"),
        ]
    )
    assert len(lines) == 1
    assert (lines[0].name, lines[0].quantity, lines[0].unit) == ("Carotte", 2, "pièce")
    assert lines[0].meals == ["Hachis", "Yakisoba", "Japchae", "Wok"]


def test_R_SHOP_02_unit_spellings_are_merged():
    lines = group(
        [
            Need("Huile d'olive", 1, "c. à s.", "A"),
            Need("Huile d'olive", 0.5, "c. à soupe", "B"),
            Need("Ail", 1, "gousse", "A"),
            Need("Ail haché", 2, "gousse(s)", "B"),
        ]
    )
    by = {x.name: x for x in lines}
    assert (by["Huile d'olive"].quantity, by["Huile d'olive"].unit) == (1.5, "c. à soupe")
    assert (by["Ail"].quantity, by["Ail"].unit) == (3, "gousse")


def test_R_SHOP_02_several_units_stay_on_one_line():
    lines = group([Need("Oignon", 1, "pièce", "A"), Need("Oignon émincé", 150, "g", "B"), Need("Oignon", 50, "g", "C")])
    assert len(lines) == 1
    assert lines[0].quantity is None and lines[0].unit == "1 pièce + 200 g"


def test_R_SHOP_02_unknown_quantity_is_kept_without_number():
    lines = group([Need("Sel", None, "", "A"), Need("sel", None, "", "B")])
    assert len(lines) == 1 and lines[0].quantity is None and lines[0].meals == ["A", "B"]


def test_R_SHOP_02_display_units():
    assert group([Need("Eau", 50, "ml", "A")])[0].unit == "ml"
    assert group([Need("Eau", 1500, "ml", "A")])[0].quantity == 1.5
    assert group([Need("Farine", 999, "g", "A")])[0].unit == "g"
