"""Deterministic fake LLM: tests, dev demos and end-to-end runs. Never used in production."""

from __future__ import annotations

from typing import Any, TypeVar

from pydantic import BaseModel

from itadaki.engine.schemas import CritiqueOut, IngredientOut, MenuItemOut, MenuOut, RecipeOut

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
        raise ValueError(task)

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
