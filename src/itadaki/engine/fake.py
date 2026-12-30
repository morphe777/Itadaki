"""Deterministic fake LLM: tests, dev demos and end-to-end runs. Never used in production."""

from __future__ import annotations

import struct
import zlib
from collections.abc import Sequence
from typing import Any, TypeVar

from pydantic import BaseModel

from itadaki.domain import timing
from itadaki.domain.ingredients import fold
from itadaki.engine.schemas import (
    AuditOut,
    BetterOut,
    ChefOut,
    ChoiceOut,
    ComboOut,
    CombosOut,
    CritiqueOut,
    DiscoveryRecipeOut,
    DuplicatesOut,
    EstimateOut,
    EstimatesOut,
    GroupOut,
    GroupsOut,
    IngredientOut,
    LinkOut,
    LinksOut,
    MenuCritiqueOut,
    PhotoRecipeOut,
    PointOut,
    ProductCardOut,
    ProductCardsOut,
    RecipeOut,
    RecipeReviewOut,
    SlotRemarkOut,
    StepsOut,
    TitleOut,
    TitlesOut,
    UnitWeightOut,
    WordOut,
)
from itadaki.engine.websearch import WebResult
from itadaki.openfoodfacts import OpenFoodFacts, tidy
from itadaki.shops import Found
from itadaki.webpage import Page

T = TypeVar("T", bound=BaseModel)


class FakeLLM:
    def __init__(self, rejections: dict[str, int] | None = None) -> None:
        self.rejections = dict(rejections or {})  # critic -> how many times it says no first
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.images: list[bytes] = []  # those of the last call
        self.unreadable = False  # photo_to_recipe: nothing to read on the photo
        self.new_counter = 0
        self.no_group = False  # product_groups: the need is not clear
        self.chosen: set[str] = set()  # dishes already given by the chef

    def structured(
        self,
        *,
        task: str,
        system: str,
        payload: dict[str, Any],
        schema: type[T],
        web_search: bool = False,
        images: Sequence[bytes] = (),
    ) -> T:
        self.calls.append((task, payload))
        self.images = list(images)
        if task == "chef":
            return self._menu(payload)  # type: ignore[return-value]
        if task in ("nutritionist", "red_team"):
            left = self.rejections.get(task, 0)
            if left > 0:
                self.rejections[task] = left - 1
                slot = payload["menu"][0]["slot"]
                remark = SlotRemarkOut(slot=slot, text=f"{task}: trop de féculents", short="Trop de féculents")
                return MenuCritiqueOut(ok=False, remarks=[remark])  # type: ignore[return-value]
            return MenuCritiqueOut(ok=True, remarks=[])  # type: ignore[return-value]
        if task == "recipe_estimate":
            found = [
                EstimateOut(
                    id=r["id"], prep_minutes=10, cook_minutes=15, effort="simple", description=f"{r['name']} : test."
                )
                for r in payload["recipes"]
            ]
            return EstimatesOut(recipes=found)  # type: ignore[return-value]
        if task == "recipe_steps":
            names = ", ".join(i["name"] for i in payload["recipe"]["ingredients"]) or "tout"
            steps = [f"1. Préparer : {names}.", "Cuire 20 min\nà feu doux.", " ", "- Servir."]
            return StepsOut(steps=steps)  # type: ignore[return-value]
        if task == "recipe_review":  # wrong: more than 1 kg of something; put back to 300 g
            recipe = payload["recipe"]
            items = [IngredientOut(**i) for i in recipe["ingredients"]]
            wrong = [i for i in items if i.unit == "g" and (i.quantity or 0) > 1000]
            remarks = [f"{i.name} : {i.quantity:g} g, c'est trop pour {recipe['base_servings']}." for i in wrong]
            for i in wrong:
                i.quantity = 300
            return RecipeReviewOut(  # type: ignore[return-value]
                ok=not wrong,
                remarks=remarks,
                base_servings=recipe["base_servings"],
                ingredients=items,
                steps=recipe["steps"],
            )
        if task == "idea_to_recipe":
            return self._recipe(str(payload.get("idea", "Idée")))  # type: ignore[return-value]
        if task == "photo_to_recipe":
            name = "" if self.unreadable or "floue" in payload["idea"].lower() else f"{payload['idea']} (lue)"
            base = self._recipe(name).model_dump()
            return PhotoRecipeOut(**{**base, "readable": bool(name)})  # type: ignore[return-value]
        if task == "url_to_recipe":
            page = payload["page"]
            name = (page.get("recipe") or {}).get("name") or page.get("title") or "Recette importée"
            return self._recipe(str(name))  # type: ignore[return-value]
        if task == "keyword_spelling":
            return WordOut(word=payload["word"].replace("frayer", "fryer"))  # type: ignore[return-value]
        if task == "discovery_keywords":
            words = payload["focus"] or payload["favourites"] or ["japonais"]
            n = len(payload["tried"])
            combos = [ComboOut(words=[words[i % len(words)], f"style {n + i + 1}"]) for i in range(payload["count"])]
            return CombosOut(combos=combos)  # type: ignore[return-value]
        if task == "discovery_titles":
            return TitlesOut(titles=[self._title(payload) for _ in range(payload["count"])])  # type: ignore[return-value]
        if task == "discovery_filter":
            return DuplicatesOut(duplicates=[])  # type: ignore[return-value]
        if task == "discovery_write":
            base = self._recipe(payload["dish"]["name"]).model_dump()
            original = payload["dish"]["original_name"] or "テスト"
            out = DiscoveryRecipeOut(**{**base, "original_name": original, "tips": "Un peu plus de sauce."})
            out.ingredients.append(IngredientOut(name="Poulet", quantity=500, unit="g"))
            return out  # type: ignore[return-value]
        if task == "discovery_review":
            return CritiqueOut(ok=True, remarks=[])  # type: ignore[return-value]
        if task == "product_links":  # the products whose name begins like the ingredient
            links = []
            for i in payload["ingredients"]:
                start = fold(i["name"])[:4]
                right = [
                    p["id"]
                    for p in payload["products"]
                    if fold(p["name"]).startswith(start) and p["id"] in i.get("candidates", [p["id"]])
                ]
                weights = [UnitWeightOut(unit="pièce", grams=100)] if "pièce" in i["units"] else []
                never = start == "eau"
                links.append(LinkOut(id=i["id"], products=right, never_bought=never, weights=weights, search=i["name"]))
            return LinksOut(ingredients=links)  # type: ignore[return-value]
        if task == "product_audit":
            better = [BetterOut(id=c["id"], reason="Moins sucré.") for c in payload["candidates"][:1]]
            return AuditOut(  # type: ignore[return-value]
                summary="Très sucré." if better else "Bon produit.",
                points=[PointOut(good=False, text="Le sucre est le premier ingrédient.")],
                better=better,
            )
        if task == "product_groups":  # the first word of the name
            return GroupsOut(  # type: ignore[return-value]
                products=[
                    GroupOut(id=p["id"], group="" if self.no_group else p["name"].split()[0])
                    for p in payload["products"]
                ]
            )
        if task == "product_review":  # wrong: no aisle, or « vrac » in the name
            cards = []
            for p in payload["products"]:
                fine = bool(p["aisle"]) and "vrac" not in p["name"]
                cards.append(
                    ProductCardOut(
                        id=p["id"],
                        ok=fine,
                        name=p["name"].replace(" vrac", ""),
                        brand=p["brand"],
                        aisle=p["aisle"] or payload["aisles"][0],
                        amount=p["amount"],
                        amount_unit=p["amount_unit"],
                        reason="" if fine else "Le rayon et le nom ne vont pas ensemble.",
                        proofs=[p["web"][0]["n"]] if p["web"] else [],
                    )
                )
            return ProductCardsOut(products=cards)  # type: ignore[return-value]
        raise ValueError(task)

    def _title(self, payload: dict[str, Any]) -> TitleOut:
        """« Donburi test 1 », 2…: the first number not known yet."""
        known = " ".join(payload["known"])
        self.new_counter += 1
        while f"Donburi test {self.new_counter} " in f"{known} ":
            self.new_counter += 1
        n = self.new_counter
        combo = payload["combos"][n % len(payload["combos"])]["id"] if payload["combos"] else 0
        return TitleOut(
            name=f"Donburi test {n}", original_name=f"テスト丼{n} (Tesuto-don {n})", country="JP", combo=combo
        )

    def _recipe(self, name: str) -> RecipeOut:
        return RecipeOut(
            name=name,
            base_servings=4,
            ingredients=[
                IngredientOut(name="Riz", quantity=300, unit="g"),
                IngredientOut(name="Sauce soja", quantity=3, unit="cl"),
            ],
            steps=["Cuire le riz.", "Assaisonner et servir."],
            tags=["japonais", "rapide"],
            equipment=[],
            prep_minutes=10,
            cook_minutes=15,
            effort="simple",
        )

    def _menu(self, payload: dict[str, Any]) -> ChefOut:
        """Fills the meals in time order: recipes, then plates, then discoveries, never a dish seen before."""
        fixing = any("remarks" in m for m in payload["meals"])
        taken = {e["dish"]["name"] for e in payload["kept"] if e["dish"]} | {m.get("refused") for m in payload["meals"]}
        pool = [d for d in payload["dishes"] if d["name"] not in taken and not (fixing and d["ref"] in self.chosen)]
        known, new = ([d for d in pool if d["kind"] == k] for k in ("known", "new"))
        by: dict[str, list[int]] = {}
        for c in payload["components"]:
            by.setdefault(c["category"], []).append(c["id"])
        share = payload["share"]
        n = len(payload["meals"])
        plates, news = share["plates"] or 0, share["discoveries_max"]
        kinds = ["known"] * (n - plates - news) + ["plate"] * plates + ["new"] * news
        made = [p["components"] for p in payload["known_plates"]]
        out: list[ChoiceOut] = []
        for i, meal in enumerate(payload["meals"]):
            kind = kinds[i] if i < len(kinds) else "known"
            if kind == "plate":
                ids = made.pop(0) if made else [by[c][i % len(by[c])] for c in ("protein", "starch", "vegetable")]
                out.append(ChoiceOut(slot=meal["slot"], components=ids, reason="ok"))
                continue
            limit, most = meal.get("max_minutes"), meal.get("max_effort", "elaborate")
            for options in (known, new) if kind == "known" else (new, known):
                fits = [
                    d
                    for d in options
                    if timing.fits(d["minutes"], limit) and timing.effort_fits(d.get("effort", ""), most)
                ]
                if fits:
                    options.remove(fits[0])
                    self.chosen.add(fits[0]["ref"])
                    out.append(ChoiceOut(slot=meal["slot"], dish=fits[0]["ref"], reason="ok"))
                    break
        return ChefOut(meals=out)


def _png(red: int, green: int, blue: int) -> bytes:
    """A plain 64 × 48 picture."""

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    rows = b"".join(b"\x00" + bytes((red, green, blue)) * 64 for _ in range(48))
    header = struct.pack(">IIBBBBB", 64, 48, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


class FakeWeb:
    """Invented pages and pictures for the discovery engine: no network."""

    def search(self, query: str) -> list[WebResult]:
        return [WebResult(query, f"https://recettes.example.test/{abs(zlib.crc32(query.encode()))}", "")]

    def page(self, url: str) -> Page:
        recipe = {
            "@type": "Recipe",
            "image": f"{url}.png",
            "recipeIngredient": ["300 g de riz"],
            "recipeInstructions": ["Cuire."],
            "aggregateRating": {"ratingValue": "4.6", "ratingCount": "120"},
        }
        return Page(url, "Recette", recipe, "", f"{url}.png")

    def images(self, query: str) -> list[str]:
        return []

    def picture(self, url: str) -> tuple[bytes, str]:
        tint = zlib.crc32(url.encode()) % 60
        return _png(190 + tint, 120 + tint, 70 + tint), "image/png"


def _food(code: str, name: str, brand: str, nutriscore: str, nova: int, green: str, **more: Any) -> dict[str, Any]:
    raw = {
        "code": code,
        "product_name": name,
        "brands": brand,
        "nutriscore_grade": nutriscore,
        "nova_group": nova,
        "ecoscore_grade": green,
        "quantity": "500 g",
        "categories_tags": ["en:foods", "en:test-biscuits"],
        "stores_tags": ["carrefour"],
        "ingredients_text_fr": "Sucre, farine de blé, sel.",
        "nutriments": {"sugars_100g": 30, "salt_100g": 0.5},
        "unique_scans_n": 10,
    }
    return tidy(raw | more)


class FakeFood(OpenFoodFacts):
    """Invented products: no network."""

    def __init__(self) -> None:
        self.asked: list[str] = []
        self.known = {
            p["ean"]: p
            for p in (
                _food("2000000000015", "Biscuits test", "Marque A", "e", 4, "d"),
                _food("2000000000022", "Biscuits test avoine", "Marque B", "b", 3, "b", stores_tags=["la-fourche"]),
                _food(
                    "2000000000039",
                    "Riz test",
                    "Marque A",
                    "a",
                    1,
                    "b",
                    quantity="1 kg",
                    categories_tags=["en:rices"],
                    image_front_small_url="https://images.example.test/rice.200.jpg",
                ),
            )
        }

    def product(self, ean: str) -> dict[str, Any] | None:
        self.asked.append(ean)
        return self.known.get(ean)

    def search(self, words: str = "", category: str = "", stores: list[str] | None = None) -> list[dict[str, Any]]:
        start = fold(words)[:4]
        return [
            p
            for p in self.known.values()
            if (category in p["categories"] if category else fold(p["name"]).startswith(start))
        ]

    def prices(self, ean: str) -> list[dict[str, Any]]:
        return []


def fake_shop(url: str) -> Found | None:
    return None
