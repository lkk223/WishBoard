"""Vision client retries, usage estimation and safe failures."""

from __future__ import annotations

import asyncio
import json
import secrets

import httpx
import pytest

from app.config import Settings
from app.errors import LLMServiceError
from app.llm import VisionClient, estimate_usage

TINY_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR9sAAAAASUVORK5CYII="


def llm_settings(tmp_path, **overrides) -> Settings:
    values = {
        "openai_api_key": secrets.token_urlsafe(24),
        "openai_base_url": "https://vision.test/v1",
        "openai_model": "fake-vision",
        "openai_max_retries": 1,
        "openai_timeout_seconds": 5,
        "demo_mode": False,
        "database_path": tmp_path / "llm.db",
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)


def completion(content: str, *, prompt_tokens=100, completion_tokens=50) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "model": "fake-vision-2026",
            "choices": [{"message": {"role": "assistant", "content": content}}],
            "usage": {
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "total_tokens": prompt_tokens + completion_tokens,
            },
        },
    )


def test_retries_once_after_invalid_json(tmp_path):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if len(calls) == 1:
            return completion("this is definitely not json")
        return completion(json.dumps({"title": "Recovered", "html": "<h1>ok</h1>"}))

    settings = llm_settings(tmp_path)
    client = VisionClient(settings, transport=httpx.MockTransport(handler))
    result = asyncio.run(client.generate("ui", TINY_DATA_URL))
    assert result.data["title"] == "Recovered"
    assert len(calls) == 2
    assert calls[0].headers["authorization"] == f"Bearer {settings.openai_api_key}"
    retry_body = json.loads(calls[1].content)
    assert "严格解析" in json.dumps(retry_body, ensure_ascii=False)


def test_surfaces_invalid_json_after_retries_exhausted(tmp_path):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return completion("still not json")

    client = VisionClient(llm_settings(tmp_path, openai_max_retries=1), transport=httpx.MockTransport(handler))
    with pytest.raises(LLMServiceError) as error:
        asyncio.run(client.generate("math", TINY_DATA_URL))
    assert error.value.code == "llm_invalid_json"
    assert len(calls) == 2


def test_does_not_retry_auth_failure(tmp_path):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(401, json={"error": {"message": "invalid key"}})

    client = VisionClient(llm_settings(tmp_path), transport=httpx.MockTransport(handler))
    with pytest.raises(LLMServiceError) as error:
        asyncio.run(client.generate("notes", TINY_DATA_URL))
    assert error.value.code == "llm_unauthorized"
    assert len(calls) == 1


def test_missing_api_key_does_not_call_network(tmp_path):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return completion("{}")

    client = VisionClient(
        llm_settings(tmp_path, openai_api_key=""),
        transport=httpx.MockTransport(handler),
    )
    with pytest.raises(LLMServiceError) as error:
        asyncio.run(client.generate("ui", TINY_DATA_URL))
    assert error.value.code == "missing_api_key"
    assert not calls


def test_extracts_content_from_parts(tmp_path):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": [
                                {"type": "text", "text": '{"title":'},
                                {"type": "text", "text": '"Parts"}'},
                            ]
                        }
                    }
                ],
                "usage": {"prompt_tokens": 1, "completion_tokens": 2},
            },
        )

    client = VisionClient(llm_settings(tmp_path), transport=httpx.MockTransport(handler))
    result = asyncio.run(client.generate("ui", TINY_DATA_URL))
    assert result.data["title"] == "Parts"
    assert result.model


def test_provider_5xx_is_retried_then_reported(tmp_path):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(500, json={"error": {"message": "upstream exploded"}})

    client = VisionClient(llm_settings(tmp_path, openai_max_retries=1), transport=httpx.MockTransport(handler))
    with pytest.raises(LLMServiceError) as error:
        asyncio.run(client.generate("ui", TINY_DATA_URL))
    assert error.value.code == "llm_provider_error"
    assert len(calls) == 2


def test_estimate_usage_uses_provider_tokens_when_present(tmp_path):
    settings = llm_settings(tmp_path, input_cost_per_mtok=1.0, output_cost_per_mtok=2.0)
    estimated = estimate_usage(settings, {"prompt_tokens": 1000, "completion_tokens": 500, "total_tokens": 1500})
    assert estimated["total_tokens"] == 1500
    assert estimated["estimated_cost_usd"] == 0.002
    assert estimated["usage_estimated"] is False


def test_estimate_usage_falls_back_when_missing(tmp_path):
    settings = llm_settings(tmp_path)
    estimated = estimate_usage(settings, {}, prompt="x" * 40, raw_output="y" * 40)
    assert estimated["usage_estimated"] is True
    assert estimated["input_tokens"] >= 800
    assert estimated["total_tokens"] == estimated["input_tokens"] + estimated["output_tokens"]


def test_endpoint_accepts_chat_completions_url(tmp_path):
    settings = llm_settings(tmp_path, openai_base_url="https://vision.test/v1/chat/completions")
    assert VisionClient(settings).endpoint == "https://vision.test/v1/chat/completions"
