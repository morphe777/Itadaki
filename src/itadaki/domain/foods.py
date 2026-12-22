"""Main starch and main protein of a dish, read in its ingredients (R-FOOD-01). No AI (D-03).

R-FOOD-01: each ingredient is matched on its words (« Pâtes » is pasta, « Pâte de curry » is not). The main one is the
heaviest; without weights, the first. Egg, cheese, tofu and pulses are the protein only when there is no meat or fish;
pulses are the starch only when there is no other one.
The value found can be corrected in the recipe: « none » says there is none.
"""

from __future__ import annotations

import re

from itadaki.domain import ingredients, shopping

STARCHES = ("rice", "pasta", "noodles", "potato", "bread", "semolina", "grain", "pulses")
PROTEINS = ("beef", "pork", "poultry", "lamb", "fish", "seafood", "egg", "cheese", "tofu", "pulses")
NONE = "none"
_LIGHT = ("egg", "cheese", "tofu", "pulses")

# Never the starch or the protein, whatever the words: stocks, flours, sauces, pastes…
_NOT_FOOD = re.compile(
    r"^(bouillon|fond|fumet|cube|farine|fecule|amidon|vinaigre|sauce|huile|lait|creme|chapelure|panure|"
    r"pate (de|d|a) (curry|miso|sesame|piment|tomate)|pate miso|levure|sirop|vin|graisse|beurre|gelatine|sel|"
    r"nuoc|epice|assaisonnement|arome)\b"
)
_STARCH_WORDS: list[tuple[str, str]] = [
    (r"(nouille|vermicelle|ramen|udon|soba|somen|shirataki|yakisoba)", "noodles"),
    (r"(riz|risotto|arborio|basmati)", "rice"),
    (r"(spaghetti|coquillette|macaroni|penne|tagliatelle|lasagne|ravioli|raviole|raviolis|gnocchi|tortellini|fusilli|"
     r"linguine|farfalle|cannelloni|rigatoni|torti|torsade|pasta)", "pasta"),
    (r"(pomme de terre|patate|grenaille|frite|potatoe|potatoes)", "potato"),
    (r"(pain|baguette|bun|burger|tortilla|wrap|naan|pita|brioche|galette|pizza|pate (a pizza|brisee|feuilletee))",
     "bread"),
    (r"(semoule|couscous)", "semolina"),
    (r"(quinoa|boulgour|polenta|ble|epeautre|orge|avoine|sarrasin)", "grain"),
    (r"(lentille|pois? chiche|haricot (rouge|blanc|noir|coco)|pois? casse|flageolet)", "pulses"),
]  # fmt: skip
_PROTEIN_WORDS: list[tuple[str, str]] = [
    (r"(boeuf|steak|bavette|entrecote|paleron|gite|veau|onglet|rumsteck)", "beef"),
    (r"(porc|jambon|lardon|saucisse|chipolata|bacon|chorizo|lard|echine|poitrine fumee|saucisson|andouillette)",
     "pork"),
    (r"(poulet|dinde|canard|volaille|pintade|nugget|cordon bleu)", "poultry"),
    (r"(agneau|mouton|merguez)", "lamb"),
    (r"(poisson|saumon|thon|cabillaud|colin|truite|sardine|maquereau|lieu|merlu|dorade|bar|anguille|surimi)", "fish"),
    (r"(crevette|moule|calamar|calmar|poulpe|saint jacque|crabe|fruit de mer|gambas)", "seafood"),
    (r"(oeuf)", "egg"),
    (r"(tofu|tempeh|seitan)", "tofu"),
    (r"(lentille|pois? chiche|falafel|haricot (rouge|blanc|noir|coco)|pois? casse)", "pulses"),
    (r"(fromage|mozzarella|chevre|feta|raclette|reblochon|comte|halloumi|paneer|ricotta)", "cheese"),
]  # fmt: skip
_STARCH = [(re.compile(rf"\b{words}\b"), kind) for words, kind in _STARCH_WORDS]
_PROTEIN = [(re.compile(rf"\b{words}\b"), kind) for words, kind in _PROTEIN_WORDS]

# Foods a name promises without any doubt. Not « steak » (de chou-fleur), « nugget » (de tofu) nor « poisson » (lotte).
_NAMED = re.compile(
    r"\b(boeuf|veau|porc|jambon|lardon|saucisse|chorizo|poulet|dinde|canard|agneau|saumon|thon|cabillaud|truite|"
    r"sardine|maquereau|crevette|calamar|poulpe|oeuf|tofu|lentille|pois? chiche)\b"
)

Amount = tuple[str, float | None, str]  # ingredient name, quantity, unit


def _kind(name: str, table: list[tuple[re.Pattern[str], str]], starch: bool) -> str:
    key = ingredients.key(name.replace("-", " ").replace("'", " "))
    if _NOT_FOOD.match(key):
        return ""
    if starch and ingredients.fold(name).startswith("pates"):  # « Pâtes »: the plural is the only sign
        return "pasta"
    return next((kind for pattern, kind in table if pattern.search(key)), "")


def _kinds(text: str) -> set[str]:
    return {kind for pattern, kind in _PROTEIN if pattern.search(text)}


def _words(text: str) -> str:
    return " ".join(ingredients.key(w) for w in re.split(r"[^\w]+", ingredients.fold(text)) if w)


def proteins_absent(name: str, items: list[str]) -> list[str]:
    """R-DISC-14: the meats, fish, eggs… a dish name cites while no ingredient is of that kind."""
    present = set().union(*(_kinds(_words(i)) for i in items))
    return [m.group().replace("oeuf", "œuf") for m in _NAMED.finditer(_words(name)) if not _kinds(m.group()) & present]


def _main(items: list[Amount], table: list[tuple[re.Pattern[str], str]], starch: bool) -> str:
    weights: dict[str, float] = {}
    for name, quantity, unit in items:
        kind = _kind(name, table, starch)
        if kind:
            amount, base = shopping.to_base(quantity, unit)
            grams = amount if base == "g" and amount is not None else 0.0
            weights[kind] = weights.get(kind, 0.0) + grams
    light = ("pulses",) if starch else _LIGHT
    strong = {k: w for k, w in weights.items() if k not in light}
    pool = strong or weights
    return max(pool, key=lambda k: pool[k]) if pool else ""  # equal weights: the first met


def starch_of(items: list[Amount], chosen: str = "") -> str:
    """R-FOOD-01: the main starch, "" when there is none. ``chosen``: the value set by hand in the recipe."""
    return "" if chosen == NONE else chosen or _main(items, _STARCH, True)


def protein_of(items: list[Amount], chosen: str = "") -> str:
    """R-FOOD-01: the main protein, "" when there is none."""
    return "" if chosen == NONE else chosen or _main(items, _PROTEIN, False)
