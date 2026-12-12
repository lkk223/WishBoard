"""Async client for OpenAI-compatible vision endpoints.

Compatible with GPT-4o, Claude via OpenAI-compatible proxies, Qwen-VL,
Gemini's OpenAI endpoint, OpenRouter and other providers that accept
``image_url`` data URLs.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from typing import Any

import httpx

from .cleaners import OutputParseError, extract_json_object
from .config import Settings
from .errors import LLMServiceError
from .prompts import SYSTEM_PROMPT, build_prompt, build_retry_message

logger = logging.getLogger("wishboard.llm")


@dataclass
class VisionResult:
    data: dict[str, Any]
    usage: dict[str, Any] = field(default_factory=dict)
    model: str = ""
    raw: str = ""


def _content_to_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        chunks: list[str] = []
        for part in content:
            if isinstance(part, str):
                chunks.append(part)
            elif isinstance(part, dict):
                text = part.get("text")
                if isinstance(text, str):
                    chunks.append(text)
                elif isinstance(text, dict) and isinstance(text.get("value"), str):
                    chunks.append(text["value"])
        return "\n".join(chunks)
    return ""


def _provider_error_message(response: httpx.Response) -> str:
    try:
        payload = response.json()
        error = payload.get("error") if isinstance(payload, dict) else None
        if isinstance(error, dict):
            message = error.get("message") or error.get("detail")
            if message:
                return str(message).replace("\n", " ")[:300]
        if isinstance(payload, dict) and payload.get("message"):
            return str(payload["message"]).replace("\n", " ")[:300]
    except (ValueError, TypeError):
        pass
    return response.text.replace("\n", " ")[:300] if response.text else ""


def _is_retryable_status(status_code: int) -> bool:
    return status_code in {408, 409, 429} or status_code >= 500


class VisionClient:
    """Small, stateless client that returns parsed JSON plus usage."""

    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.settings = settings
        self.transport = transport

    @property
    def endpoint(self) -> str:
        base = self.settings.openai_base_url.rstrip("/")
        if base.endswith("/chat/completions"):
            return base
        return f"{base}/chat/completions"

    async def generate(self, action: str, image_data_url: str) -> VisionResult:
        if not self.settings.openai_api_key:
            raise LLMServiceError(
                "LIVE 模式尚未配置 API Key。",
                code="missing_api_key",
                hint="在 .env 中设置 OPENAI_API_KEY，或在界面切回 DEMO 模式。",
            )

        prompt = build_prompt(action)
        base_messages: list[dict[str, Any]] = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": image_data_url}},
                ],
            },
        ]
        headers = {
            "Authorization": f"Bearer {self.settings.openai_api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "WishBoard/1.0 (+https://github.com/lkk223/WishBoard)",
        }
        max_attempts = self.settings.openai_max_retries + 1
        last_error: Exception | None = None

        timeout = httpx.Timeout(
            self.settings.openai_timeout_seconds,
            connect=min(20.0, self.settings.openai_timeout_seconds),
        )

        async with httpx.AsyncClient(timeout=timeout, transport=self.transport) as client:
            for attempt in range(1, max_attempts + 1):
                messages = list(base_messages)
                if last_error is not None:
                    messages.append({"role": "user", "content": build_retry_message(str(last_error))})

                payload = {
                    "model": self.settings.effective_model,
                    "messages": messages,
                    "temperature": self.settings.openai_temperature,
                    "max_tokens": self.settings.openai_max_tokens,
                }

                try:
                    response = await client.post(self.endpoint, headers=headers, json=payload)
                except (httpx.ConnectError, httpx.ReadTimeout, httpx.TimeoutException, httpx.RemoteProtocolError) as exc:
                    last_error = exc
                    logger.warning("Vision request failed on attempt %s/%s: %s", attempt, max_attempts, type(exc).__name__)
                    if attempt >= max_attempts:
                        raise LLMServiceError(
                            "无法连接到视觉模型服务。",
                            code="llm_unreachable",
                            hint="请检查 OPENAI_BASE_URL、网络或代理设置后重试。",
                        ) from exc
                    await asyncio.sleep(0.7 * (2 ** (attempt - 1)))
                    continue
                except httpx.HTTPError as exc:
                    logger.warning("HTTP client error on attempt %s: %s", attempt, type(exc).__name__)
                    raise LLMServiceError("调用视觉模型时发生网络错误。", code="llm_network_error") from exc

                if response.status_code != 200:
                    detail = _provider_error_message(response)
                    if response.status_code in {401, 403}:
                        raise LLMServiceError(
                            "视觉模型拒绝了认证，请检查 API Key 或模型权限。",
                            code="llm_unauthorized",
                            hint="确认 OPENAI_API_KEY、OPENAI_BASE_URL 与模型名称互相匹配。",
                        )
                    if _is_retryable_status(response.status_code) and attempt < max_attempts:
                        last_error = RuntimeError(f"provider status {response.status_code}: {detail}")
                        logger.warning("Retryable provider status %s on attempt %s", response.status_code, attempt)
                        await asyncio.sleep(0.8 * (2 ** (attempt - 1)))
                        continue
                    raise LLMServiceError(
                        f"视觉模型返回错误（HTTP {response.status_code}）。",
                        code="llm_provider_error",
                        hint=(detail or "请稍后重试，或更换兼容的视觉模型。")[:300],
                    )

                try:
                    body = response.json()
                except ValueError as exc:
                    last_error = exc
                    if attempt < max_attempts:
                        await asyncio.sleep(0.5 * attempt)
                        continue
                    raise LLMServiceError("视觉模型返回了非 JSON 响应。", code="llm_bad_response") from exc

                try:
                    choices = body.get("choices") or []
                    message = choices[0].get("message") or {}
                    if message.get("refusal"):
                        raise LLMServiceError(
                            "视觉模型拒绝了这次生成请求。",
                            code="llm_refused",
                            hint="请调整画布内容后重试。",
                        )
                    content = _content_to_text(message.get("content"))
                    if not content.strip():
                        raise OutputParseError("模型返回内容为空。")
                    parsed = extract_json_object(content)
                    if not isinstance(parsed, dict):
                        raise OutputParseError("模型输出不是 JSON 对象。")
                except LLMServiceError:
                    raise
                except (OutputParseError, KeyError, IndexError, TypeError, AttributeError) as exc:
                    last_error = exc
                    logger.info("Vision output parse failed on attempt %s/%s", attempt, max_attempts)
                    if attempt >= max_attempts:
                        raise LLMServiceError(
                            "模型输出无法解析为约定的 JSON，已自动重试仍失败。",
                            code="llm_invalid_json",
                            hint="请重试一次；如持续失败，请换用支持视觉与 JSON 输出的模型。",
                        ) from exc
                    await asyncio.sleep(0.45 * attempt)
                    continue

                usage = body.get("usage") if isinstance(body.get("usage"), dict) else {}
                model = str(body.get("model") or self.settings.effective_model)
                return VisionResult(data=parsed, usage=usage, model=model, raw=content)

        raise LLMServiceError(
            "视觉模型调用失败。",
            code="llm_unknown_error",
            hint="请稍后重试。",
        )


def estimate_usage(
    settings: Settings,
    usage: dict[str, Any],
    *,
    prompt: str = "",
    raw_output: str = "",
) -> dict[str, Any]:
    """Normalise provider usage, estimating only when a provider omits it."""
    input_tokens = usage.get("prompt_tokens") or usage.get("input_tokens")
    output_tokens = usage.get("completion_tokens") or usage.get("output_tokens")
    total_tokens = usage.get("total_tokens")
    estimated = False
    if not isinstance(input_tokens, int) or input_tokens < 0:
        input_tokens = max(1, len(prompt) // 4 + 800)
        estimated = True
    if not isinstance(output_tokens, int) or output_tokens < 0:
        output_tokens = max(1, len(raw_output) // 4)
        estimated = True
    if not isinstance(total_tokens, int) or total_tokens < input_tokens + output_tokens:
        total_tokens = input_tokens + output_tokens
    cost = (
        input_tokens / 1_000_000 * settings.input_cost_per_mtok
        + output_tokens / 1_000_000 * settings.output_cost_per_mtok
    )
    return {
        "input_tokens": int(input_tokens),
        "output_tokens": int(output_tokens),
        "total_tokens": int(total_tokens),
        "estimated_cost_usd": round(cost, 6),
        "usage_estimated": estimated,
    }


def demo_usage(settings: Settings, action: str, counts: dict[str, int]) -> dict[str, Any]:
    input_tokens = int(counts.get("input_tokens", 0))
    output_tokens = int(counts.get("output_tokens", 0))
    cost = (
        input_tokens / 1_000_000 * settings.input_cost_per_mtok
        + output_tokens / 1_000_000 * settings.output_cost_per_mtok
    )
    return {
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "total_tokens": input_tokens + output_tokens,
        "estimated_cost_usd": round(cost, 6),
        "usage_estimated": False,
    }
