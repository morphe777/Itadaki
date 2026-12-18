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
    # « Œuf » and « Oeuf » differ: no guessing, two lines
    assert len([x for x in lines if x.unit == "pièce"]) == 2


def test_R_SHOP_02_unknown_quantity_is_kept_without_number():
    lines = group([Need("Sel", None, "", "A"), Need("sel", None, "", "B")])
    assert len(lines) == 1 and lines[0].quantity is None and lines[0].meals == ["A", "B"]


def test_R_SHOP_02_display_units():
    assert group([Need("Eau", 50, "ml", "A")])[0].unit == "ml"
    assert group([Need("Eau", 1500, "ml", "A")])[0].quantity == 1.5
    assert group([Need("Farine", 999, "g", "A")])[0].unit == "g"
