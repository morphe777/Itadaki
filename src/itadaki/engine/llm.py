"""LLM access. Cloud API only (no local model). Claude via the official Anthropic SDK; a fake for tests."""

from __future__ import annotations

import json
import logging
import time
from typing import Any, Protocol, TypeVar

from pydantic import BaseModel

log = logging.getLogger("itadaki.llm")

T = TypeVar("T", bound=BaseModel)

WEB_SEARCH_TOOL = {"type": "web_search_20260318", "name": "web_search", "max_uses": 5}
FALLBACK_BETA = "server-side-fallback-2026-07-01"


class LLMError(RuntimeError):
    pass


class LLM(Protocol):
    def structured(
        self, *, task: str, system: str, payload: dict[str, Any], schema: type[T], web_search: bool = False
    ) -> T: ...


def render_payload(payload: dict[str, Any]) -> str:
    return "Contexte (JSON) :\n" + json.dumps(payload, ensure_ascii=False, indent=1, sort_keys=True, default=str)


class ClaudeLLM:
    """Structured outputs (validated Pydantic schema), server-side refusal fallback, one log line per call."""

    def __init__(self, model: str, api_key: str, effort: str = "medium") -> None:
        import anthropic

        self.client = anthropic.Anthropic(api_key=api_key)
        self.model = model
        self.effort = effort

    def structured(
        self, *, task: str, system: str, payload: dict[str, Any], schema: type[T], web_search: bool = False
    ) -> T:
        messages: list[dict[str, Any]] = [{"role": "user", "content": render_payload(payload)}]
        tools = [WEB_SEARCH_TOOL] if web_search else []
        started = time.monotonic()
        usage_in = usage_out = 0
        for _ in range(4):  # server tools may pause a long turn: send it back to continue
            kwargs: dict[str, Any] = {"tools": tools} if tools else {}
            response = self.client.beta.messages.parse(
                model=self.model,
                max_tokens=16000,
                system=system,
                messages=messages,  # type: ignore[arg-type]
                output_format=schema,
                output_config={"effort": self.effort},  # type: ignore[arg-type]
                betas=[FALLBACK_BETA],
                fallbacks="default",
                **kwargs,
            )
            usage_in += response.usage.input_tokens
            usage_out += response.usage.output_tokens
            if response.stop_reason != "pause_turn":
                break
            messages.append({"role": "assistant", "content": response.content})
        log.info(
            "llm_call",
            extra={
                "task": task,
                "model": self.model,
                "duration_ms": int((time.monotonic() - started) * 1000),
                "input_tokens": usage_in,
                "output_tokens": usage_out,
            },
        )
        if response.stop_reason == "refusal":
            raise LLMError(f"{task}: request declined by the model")
        if response.stop_reason == "max_tokens":
            raise LLMError(f"{task}: answer cut by max_tokens")
        parsed = response.parsed_output
        if parsed is None:
            raise LLMError(f"{task}: no structured answer (stop_reason={response.stop_reason})")
        return parsed
