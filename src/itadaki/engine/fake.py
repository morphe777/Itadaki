"""Deterministic fake LLM: tests, dev demos and end-to-end runs. Never used in production."""

from __future__ import annotations

import struct
import zlib
from typing import Any, TypeVar

from pydantic import BaseModel

from itadaki.engine.schemas import (
    CritiqueOut,
    DiscoveryRecipeOut,
    DuplicatesOut,
    IngredientOut,
    MenuItemOut,
    MenuOut,
    RecipeOut,
    TitleOut,
    TitlesOut,
)
from itadaki.engine.websearch import WebResult
from itadaki.webpage import Page

T = TypeVar("T", bound=BaseModel)


class FakeLLM:
    def __init__(self, rejections: dict[str, int] | None = None) -> None:
        self.rejections = dict(rejections or {})  # critic -> how many times it says no first
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.new_counter = 0

    def structured(
        self, *, task: str, system: str, payload: dict[str, Any], schema: type[T], web_search: bool = False
    ) -> T:
        self.calls.append((task, payload))
        if task == "generator":
            return self._menu(payload)  # type: ignore[return-value]
        if task in ("nutritionist", "red_team"):
            left = self.rejections.get(task, 0)
            if left > 0:
                self.rejections[task] = left - 1
                return CritiqueOut(ok=False, remarks=[f"{task}: trop de féculents"])  # type: ignore[return-value]
            return CritiqueOut(ok=True, remarks=[])  # type: ignore[return-value]
        if task == "idea_to_recipe":
            return self._recipe(str(payload.get("idea", "Idée")))  # type: ignore[return-value]
        if task == "url_to_recipe":
            page = payload["page"]
            name = (page.get("recipe") or {}).get("name") or page.get("title") or "Recette importée"
            return self._recipe(str(name))  # type: ignore[return-value]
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
        raise ValueError(task)

    def _title(self, payload: dict[str, Any]) -> TitleOut:
        """« Donburi test 1 », 2…: the first number not known yet."""
        known = " ".join(payload["known"])
        self.new_counter += 1
        while f"Donburi test {self.new_counter} " in f"{known} ":
            self.new_counter += 1
        n = self.new_counter
        return TitleOut(name=f"Donburi test {n}", original_name=f"テスト丼 {n}", country="JP")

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
        )

    def _menu(self, payload: dict[str, Any]) -> MenuOut:
        count = int(payload["count"])
        new_count = min(int(payload.get("new_count", 0)), count)
        planned = {str(x).lower() for x in payload.get("already_planned", [])}
        known = [c for c in payload.get("candidates", []) if c["name"].lower() not in planned]
        items: list[MenuItemOut] = []
        positions = [int(s["position"]) for s in payload.get("slots", [])]
        for c in known[: count - new_count]:
            items.append(MenuItemOut(kind="known", recipe_id=c["id"], component_ids=[], new_recipe=None, reason="ok"))
        while len(items) < count:
            self.new_counter += 1
            recipe = self._recipe(f"Donburi test {self.new_counter}")
            items.append(MenuItemOut(kind="new", recipe_id=None, component_ids=[], new_recipe=recipe, reason="ok"))
        for item, position in zip(items, positions, strict=False):
            item.slot = position  # R-PLACE-01: planned in time order
        bonus = [
            MenuItemOut(kind="known", recipe_id=c["id"], component_ids=[], new_recipe=None, reason="bonus")
            for c in known[count - new_count :][: int(payload.get("bonus_count", 0))]
        ]
        return MenuOut(items=items, bonus=bonus)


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
