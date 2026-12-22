import pytest

from itadaki.domain.ingredients import key, split_detail
from itadaki.domain.units import same as unit_of


@pytest.mark.parametrize(
    ("raw", "name", "detail"),
    [
        ("Carotte en julienne", "Carotte", "en julienne"),
        ("Poivron rouge en fines lamelles", "Poivron rouge", "en fines lamelles"),
        ("Oignon émincé", "Oignon", "émincé"),
        ("Ciboules émincées", "Ciboules", "émincées"),
        ("Bœuf émincé finement", "Bœuf", "émincé finement"),
        ("Gingembre frais râpé", "Gingembre frais", "râpé"),
        ("Chou blanc émincé (un quart de chou)", "Chou blanc", "émincé, un quart de chou"),
        ("Ail, haché", "Ail", "haché"),
        ("Carotte", "Carotte", ""),
    ],
)
def test_R_ING_01_detail_leaves_the_name(raw, name, detail):
    assert split_detail(raw) == (name, detail)


def test_R_ING_01_limits():
    # a product name is never emptied, an unknown « en … » is kept
    assert split_detail("Haché") == ("Haché", "")
    assert split_detail("Tomates concassées en boîte") == ("Tomates concassées en boîte", "")
    assert split_detail("  ") == ("", "")


def test_R_ING_01_products_sold_minced_or_grated_keep_their_name():
    assert split_detail("Boeuf haché") == ("Boeuf haché", "")
    assert split_detail("Gruyère râpé") == ("Gruyère râpé", "")
    assert split_detail("Viande hachée (5 % MG)") == ("Viande hachée", "5 % MG")
    assert split_detail("Ail haché") == ("Ail", "haché")


def test_R_SHOP_02_key_ignores_case_accents_ligatures_plural():
    assert key("Œufs") == key("oeuf") == key("Oeufs")
    assert key("Carottes râpées") == key("carotte")
    assert key("Riz") == "riz"


def test_R_SHOP_02_unit_spellings():
    assert unit_of("") == unit_of("pièce(s)") == unit_of("pièces") == "pièce"
    assert unit_of("c. à s.") == unit_of("c. à soupe") == unit_of("cs") == "c. à s."
    assert unit_of("c. à c.") == unit_of("c. à café") == "c. à c."
    assert unit_of("gousse(s)") == unit_of("gousses") == "gousse"
    assert unit_of("g") == "g" and unit_of("bouquet") == "bouquet"
