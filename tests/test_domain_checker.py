from itadaki.domain.checker import CheckContext, Dish, check


def ctx(**kw):
    base = dict(excluded_terms=["fromage", "arachide"], equipment=["Airfryer", "Four"], expected_count=1)
    base.update(kw)
    return CheckContext(**base)


def test_valid_menu_has_no_remark():
    assert check([Dish("Poulet aux herbes", ["Poulet", "Thym"], ["Four"], 1, "validated")], ctx()) == []


def test_R_CHK_01_excluded_ingredient_accent_and_case_insensitive():
    r = check([Dish("Gratin", ["FROMAGE râpé"], [], 2)], ctx())
    assert len(r) == 1 and "fromage" in r[0]


def test_R_CHK_02_missing_equipment():
    r = check([Dish("Beignets de poulet", ["Poulet"], ["Friteuse"], 3)], ctx())
    assert "Friteuse" in r[0]


def test_R_CHK_03_duplicate_recipe_name_or_plate():
    dishes = [
        Dish("A", [], [], 1),
        Dish("a", [], [], 2),
        Dish("B", [], [], 1),
        Dish("P", [], [], None, "validated", (1, 2, 3)),
    ]
    dishes.append(Dish("P2", [], [], None, "validated", (1, 2, 3)))
    r = check(dishes, ctx(expected_count=5))
    assert len(r) == 3


def test_R_CHK_03_duplicate_with_already_planned_or_fixed():
    r = check([Dish("Raviolis", [], [], 9)], ctx(used_labels=["raviolis"]))
    assert len(r) == 1


def test_R_CHK_04_failed_recipe_never_again():
    r = check([Dish("Gratin raté", [], [], 4, "failed")], ctx())
    assert len(r) == 1


def test_R_CHK_05_count():
    assert check([], ctx(expected_count=2)) == ["Il faut 2 plats, le menu en propose 0."]


def test_remarks_in_english():
    assert check([], ctx(expected_count=1), "en") == ["1 dishes are needed, the menu has 0."]


def test_R_CHK_02_empty_equipment_list_means_not_configured():
    ctx = CheckContext(excluded_terms=[], equipment=[], expected_count=1)
    assert check([Dish(label="Gratin", ingredients=[], equipment=["Four"])], ctx) == []
