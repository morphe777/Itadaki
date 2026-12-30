"""LLM access (R-AI-01). Claude via the official Anthropic SDK; OpenAI, OpenRouter and any OpenAI-compatible API
via their Chat Completions endpoint (httpx); a fake for tests."""

from __future__ import annotations

import base64
import json
import logging
import time
from collections.abc import Sequence
from typing import Any, Protocol, TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from itadaki.photos import sniff
from itadaki.tls import trusted

log = logging.getLogger("itadaki.llm")

T = TypeVar("T", bound=BaseModel)

WEB_SEARCH_TOOL = {"type": "web_search_20260318", "name": "web_search", "max_uses": 5}
FALLBACK_BETA = "server-side-fallback-2026-07-01"
# Models that accept the server-side refusal fallback (fallbacks="default"); others are called without it.
FALLBACK_MODELS = (
    "claude-fable-5-2",
    "claude-fable-5-1",
    "claude-fable-5",
    "claude-opus-5-6",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-sonnet-5-6",
    "claude-sonnet-5-5",
)


class LLMError(RuntimeError):
    pass


class LLM(Protocol):
    def structured(
        self,
        *,
        task: str,
        system: str,
        payload: dict[str, Any],
        schema: type[T],
        web_search: bool = False,
        images: Sequence[bytes] = (),
    ) -> T: ...


def render_payload(payload: dict[str, Any]) -> str:
    return "Contexte (JSON) :\n" + json.dumps(payload, ensure_ascii=False, indent=1, sort_keys=True, default=str)


def _encoded(images: Sequence[bytes]) -> list[tuple[str, str]]:
    """R-IMPORT-03: the type and the base64 text of each picture (JPEG, PNG or WebP)."""
    return [(sniff(i) or "image/jpeg", base64.b64encode(i).decode()) for i in images]


class ClaudeLLM:
    """Structured outputs (validated Pydantic schema), server-side refusal fallback, one log line per call."""

    def __init__(self, model: str, api_key: str, effort: str = "medium") -> None:
        import anthropic

        self.client = anthropic.Anthropic(api_key=api_key, timeout=600)
        self.model = model
        self.effort = effort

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
        content: Any = render_payload(payload)
        if images:  # before the text, as the guide on vision advises
            content = [
                *(
                    {"type": "image", "source": {"type": "base64", "media_type": media, "data": data}}
                    for media, data in _encoded(images)
                ),
                {"type": "text", "text": content},
            ]
        messages: list[dict[str, Any]] = [{"role": "user", "content": content}]
        tools = [WEB_SEARCH_TOOL] if web_search else []
        started = time.monotonic()
        usage_in = usage_out = 0
        for _ in range(4):  # server tools may pause a long turn: send it back to continue
            kwargs: dict[str, Any] = {"tools": tools} if tools else {}
            if self.model in FALLBACK_MODELS:
                kwargs |= {"betas": [FALLBACK_BETA], "fallbacks": "default"}
            response = self.client.beta.messages.parse(
                model=self.model,
                max_tokens=16000,
                system=system,
                messages=messages,  # type: ignore[arg-type]
                output_format=schema,
                output_config={"effort": self.effort},  # type: ignore[arg-type]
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


RETRY_PROMPT = "Réponse invalide pour le schéma JSON demandé. Réponds de nouveau, JSON seul. Erreur :"


class OpenAICompatibleLLM:
    """Chat Completions with a JSON schema response format (OpenAI, OpenRouter, or any compatible API).

    Shape from the OpenAI API reference (Chat > create) and OpenRouter's structured outputs guide:
    ``response_format = {"type": "json_schema", "json_schema": {"name", "schema", "strict"}}``. strict is off,
    because Pydantic schemas are not all strict-mode compatible: the answer is validated here instead, with one
    retry that shows the model its validation error."""

    def __init__(self, base_url: str, api_key: str, model: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model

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
        said: Any = render_payload(payload)
        if images:  # after the text, as OpenRouter advises
            said = [
                {"type": "text", "text": said},
                *(
                    {"type": "image_url", "image_url": {"url": f"data:{media};base64,{data}"}}
                    for media, data in _encoded(images)
                ),
            ]
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": system},
            {"role": "user", "content": said},
        ]
        started = time.monotonic()
        usage_in = usage_out = 0
        error = ""
        for _ in range(2):
            r = httpx.post(
                f"{self.base_url}/chat/completions",
                headers={"Authorization": f"Bearer {self.api_key}"},
                json={
                    "model": self.model,
                    "messages": messages,
                    "response_format": {
                        "type": "json_schema",
                        "json_schema": {"name": schema.__name__, "schema": schema.model_json_schema(), "strict": False},
                    },
                },
                timeout=600,
                verify=trusted(),
            )
            data = r.json() if r.status_code < 400 else {}
            choice = (data.get("choices") or [{}])[0]
            # One line per HTTP call, failed ones included: what a slow or failing provider does is visible.
            log.info(
                "llm_http_call",
                extra={
                    "task": task,
                    "model": self.model,
                    "status": r.status_code,
                    "duration_ms": int((time.monotonic() - started) * 1000),
                    "finish_reason": choice.get("finish_reason"),
                    "usage": data.get("usage"),
                },
            )
            if r.status_code >= 400:
                raise LLMError(f"{task}: HTTP {r.status_code} {r.text[:300]}")
            usage = data.get("usage") or {}
            usage_in += int(usage.get("prompt_tokens") or 0)
            usage_out += int(usage.get("completion_tokens") or 0)
            message = choice.get("message") or {}
            if message.get("refusal"):
                raise LLMError(f"{task}: request declined by the model")
            content = message.get("content") or ""
            try:
                parsed = schema.model_validate_json(_json_part(content))
            except ValidationError as exc:
                error = str(exc)[:2000]
                messages += [
                    {"role": "assistant", "content": content},
                    {
                        "role": "user",
                        "content": f"{RETRY_PROMPT}\n{error}",
                    },
                ]
                continue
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
            return parsed
        raise LLMError(f"{task}: answer does not match the schema ({error[:300]})")


def _json_part(content: str) -> str:
    """Some models wrap the JSON in a Markdown code block: keep what is between the outer braces."""
    start, end = content.find("{"), content.rfind("}")
    return content[start : end + 1] if start != -1 and end > start else content
