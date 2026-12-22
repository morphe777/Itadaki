"""R-AI-01 / R-SEARCH-01: AI and search providers, without any network call (HTTP mocked by httpx)."""

from __future__ import annotations

import json

import httpx
import pytest

from itadaki.config import Settings
from itadaki.domain.config import AppConfig, Secrets
from itadaki.engine import service, websearch
from itadaki.engine.llm import ClaudeLLM, LLMError, OpenAICompatibleLLM
from itadaki.engine.schemas import CritiqueOut


def cfg_with(provider: dict, model: str) -> AppConfig:
    return AppConfig.model_validate(
        {"ai_providers": [provider], "ai_model": {"provider_id": provider["id"], "model": model}}
    )


def test_R_AI_02_llm_follows_the_chosen_provider():
    settings = Settings(fake_llm=False)
    anthropic = cfg_with({"id": "anthropic", "kind": "anthropic", "name": "A"}, "claude-opus-5-5")
    assert isinstance(service.make_llm(settings, anthropic, Secrets(keys={"ai:anthropic": "k"})), ClaudeLLM)
    router = cfg_with({"id": "or", "kind": "openrouter", "name": "OR"}, "vendor/model-x")
    llm = service.make_llm(settings, router, Secrets(keys={"ai:or": "k"}))
    assert isinstance(llm, OpenAICompatibleLLM) and llm.base_url == "https://openrouter.ai/api/v1"
    local = cfg_with(
        {"id": "loc", "kind": "openai_compatible", "name": "L", "base_url": "http://llm.example.test/v1/"}, "m"
    )
    assert service.make_llm(settings, local, Secrets(keys={"ai:loc": "k"})).base_url == "http://llm.example.test/v1"
    with pytest.raises(Exception) as err:
        service.make_llm(settings, router, Secrets())
    assert "key missing" in str(err.value.detail)  # type: ignore[attr-defined]


def test_R_SEARCH_02_claude_web_search_only_with_a_claude_model():
    claude = cfg_with({"id": "anthropic", "kind": "anthropic", "name": "A"}, "claude-opus-5-5")
    other = cfg_with({"id": "oa", "kind": "openai", "name": "O"}, "gpt-x")
    assert service.uses_claude_web_search(claude) is True
    assert service.uses_claude_web_search(other) is False


def test_openai_compatible_validates_and_retries_once(monkeypatch):
    answers = iter(
        [
            {"choices": [{"message": {"content": '{"ok": "not a bool?"}'}}]},  # invalid: remarks missing
            {"choices": [{"message": {"content": '```json\n{"ok": true, "remarks": []}\n```'}}], "usage": {}},
        ]
    )
    sent: list[dict] = []

    def fake_post(url, headers, json, timeout):  # noqa: A002
        sent.append({"url": url, "auth": headers["Authorization"], "body": json})
        return httpx.Response(200, json=next(answers), request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", fake_post)
    llm = OpenAICompatibleLLM("https://api.example.test/v1", "key-1", "model-1")
    out = llm.structured(task="t", system="sys", payload={"a": 1}, schema=CritiqueOut)
    assert out == CritiqueOut(ok=True, remarks=[])
    assert sent[0]["url"] == "https://api.example.test/v1/chat/completions" and sent[0]["auth"] == "Bearer key-1"
    assert sent[0]["body"]["response_format"]["type"] == "json_schema"
    assert len(sent[1]["body"]["messages"]) == 4  # the invalid answer and the error were sent back


def test_openai_compatible_refusal_and_http_error(monkeypatch):
    def refusal(url, headers, json, timeout):  # noqa: A002
        body = {"choices": [{"message": {"content": None, "refusal": "no"}}]}
        return httpx.Response(200, json=body, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", refusal)
    llm = OpenAICompatibleLLM("https://api.example.test/v1", "k", "m")
    with pytest.raises(LLMError, match="declined"):
        llm.structured(task="t", system="s", payload={}, schema=CritiqueOut)
    monkeypatch.setattr(
        httpx, "post", lambda url, **kw: httpx.Response(401, text="bad key", request=httpx.Request("POST", url))
    )
    with pytest.raises(LLMError, match="HTTP 401"):
        llm.structured(task="t", system="s", payload={}, schema=CritiqueOut)


def test_R_SEARCH_01_every_enabled_provider_is_queried_and_merged(monkeypatch):
    calls: list[str] = []

    def fake_get(url, headers=None, params=None, timeout=None):
        calls.append(url)
        if "brave" in url:
            body = {"web": {"results": [{"title": "B", "url": "https://r.example.test/1", "description": "d"}]}}
        else:
            body = {
                "results": [
                    {"title": "S", "url": "https://r.example.test/1", "content": "c"},
                    {"title": "S2", "url": "https://r.example.test/2", "content": "c"},
                ]
            }
        return httpx.Response(200, json=body, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "get", fake_get)
    cfg = AppConfig.model_validate(
        {
            "search_providers": [
                {"id": "brave", "kind": "brave", "name": "Brave"},
                {"id": "sx", "kind": "searxng", "name": "SX", "url": "https://search.example.test"},
                {"id": "off", "kind": "searxng", "name": "Off", "url": "https://off.example.test", "enabled": False},
                {"id": "tv", "kind": "tavily", "name": "Tavily"},  # no key: skipped
            ]
        }
    )
    search = service.make_search(cfg, Secrets(keys={"search:brave": "bk"}))
    assert search is not None
    results = search("q")
    assert [r.url for r in results] == ["https://r.example.test/1", "https://r.example.test/2"]
    assert len(calls) == 2 and not any("off.example" in c for c in calls)
    assert service.make_search(AppConfig(), Secrets()) is None


def test_R_SEARCH_01_a_failing_provider_does_not_stop_the_others():
    def broken(q: str) -> list[websearch.WebResult]:
        raise RuntimeError("down")

    ok = lambda q: [websearch.WebResult("t", "https://r.example.test", "s")]  # noqa: E731
    assert len(websearch.combined([broken, ok])("q")) == 1
    with pytest.raises(RuntimeError):
        websearch.combined([broken])("q")


def test_R_SEARCH_03_results_alternate_between_the_providers():
    def provider(*urls: str):
        return lambda q: [websearch.WebResult("t", f"https://{u}.example.test", "s") for u in urls]

    def found(*searches) -> str:
        return " ".join(r.url.split("/")[2].split(".")[0] for r in websearch.combined(list(searches))("q"))

    # Only the first pages are read: each provider has its best ones there. A page found twice counts once.
    assert found(provider("a1", "a2", "a3"), provider("b1", "a1", "b3")) == "a1 b1 a2 a3 b3"
    # One that finds less, or nothing, leaves its place to the other.
    assert found(provider("a1"), provider("b1", "b2", "b3")) == "a1 b1 b2 b3"
    assert found(provider(), provider("b1", "b2")) == "b1 b2"


def test_R_AI_02_models_list_of_an_openai_compatible_provider(monkeypatch):
    seen = {}

    def fake_get(url, headers=None, params=None, timeout=None):
        seen.update(url=url, params=params)
        body = {"data": [{"id": "b-model"}, {"id": "a-model", "name": "A model"}]}
        return httpx.Response(200, json=body, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "get", fake_get)
    router = AppConfig.model_validate(
        {"ai_providers": [{"id": "or", "kind": "openrouter", "name": "OR"}]}
    ).ai_providers[0]
    models = service.list_models(router, "k")
    assert models == [{"id": "a-model", "name": "A model"}, {"id": "b-model", "name": "b-model"}]
    assert seen == {
        "url": "https://openrouter.ai/api/v1/models",
        "params": {"supported_parameters": "structured_outputs"},
    }
    assert json.dumps(models)
