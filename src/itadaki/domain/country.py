"""Country of a recipe (R-COUNTRY-01).

The country is a field of its own: an ISO 3166-1 alpha-2 code (« JP »), empty when unknown; the interface shows
its flag. A tag naming a country (« japonais », « korean »…) becomes the country when the recipe has none, and
leaves the tags: the tags stay for the rest (« rapide », « végétarien »…).
"""

from __future__ import annotations

import re

from itadaki.domain.shopping import normalize_name

CODE = re.compile(r"^[A-Z]{2}$")

_WORDS: dict[str, tuple[str, ...]] = {
    "JP": ("japonais", "japonaise", "japon", "japanese", "japan"),
    "KR": ("coreen", "coreenne", "coree", "korean", "korea"),
    "CN": ("chinois", "chinoise", "chine", "chinese", "china"),
    "TH": ("thai", "thailandais", "thailandaise", "thailande", "thailand"),
    "VN": ("vietnamien", "vietnamienne", "vietnam", "vietnamese"),
    "IN": ("indien", "indienne", "inde", "indian", "india"),
    "ID": ("indonesien", "indonesienne", "indonesie", "indonesian", "indonesia"),
    "PH": ("philippin", "philippine", "philippines", "filipino"),
    "IT": ("italien", "italienne", "italie", "italian", "italy"),
    "FR": ("francais", "francaise", "france", "french"),
    "ES": ("espagnol", "espagnole", "espagne", "spanish", "spain"),
    "PT": ("portugais", "portugaise", "portugal", "portuguese"),
    "GR": ("grec", "grecque", "grece", "greek", "greece"),
    "DE": ("allemand", "allemande", "allemagne", "german", "germany"),
    "GB": ("anglais", "anglaise", "britannique", "british", "english"),
    "TR": ("turc", "turque", "turquie", "turkish", "turkey"),
    "LB": ("libanais", "libanaise", "liban", "lebanese", "lebanon"),
    "MA": ("marocain", "marocaine", "maroc", "moroccan", "morocco"),
    "TN": ("tunisien", "tunisienne", "tunisie", "tunisian"),
    "DZ": ("algerien", "algerienne", "algerie", "algerian"),
    "MX": ("mexicain", "mexicaine", "mexique", "mexican", "mexico"),
    "US": ("americain", "americaine", "american", "usa"),
    "BR": ("bresilien", "bresilienne", "bresil", "brazilian", "brazil"),
    "PE": ("peruvien", "peruvienne", "perou", "peruvian", "peru"),
}
TAG_TO_CODE = {word: code for code, words in _WORDS.items() for word in words}


def code_of_tag(tag: str) -> str | None:
    key = normalize_name(tag)
    return TAG_TO_CODE.get(key) or (TAG_TO_CODE.get(key[:-1]) if key.endswith("s") else None)


def split_country(country: str, tags: list[str]) -> tuple[str, list[str]]:
    """R-COUNTRY-01: (country, tags without country names). The country set by hand wins over a tag."""
    country = country.strip().upper()
    rest = []
    for tag in tags:
        code = code_of_tag(tag)
        if code is None:
            rest.append(tag)
        elif not country:
            country = code
    return country, rest
