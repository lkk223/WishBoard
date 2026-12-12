"""Generation orchestration and SSE-ready event pipeline."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import time
import uuid
from collections.abc import AsyncIterator
from typing import Any

from .cleaners import ACTION_META, OutputParseError, normalize_action_output
from .config import Settings
from .db import SnapshotRepository, new_snapshot_id, utc_now_iso
from .demo import DEMO_USAGE, PRESET_BY_ID, load_demo_case
from .errors import WishBoardError
from .llm import VisionClient, demo_usage, estimate_usage
from .models import GenerateRequest, GenerationResult, Metrics, StageRecord
from .security import validate_image_data_url

logger = logging.getLogger("wishboard.generation")

STAGE_DEFS = [
    ("capture", "截取画布"),
    ("vision", "视觉理解"),
    ("compose", "结构化生成"),
    ("render", "渲染完成"),
]
ACTIVE_PROGRESS = [6, 32, 58, 84]
DONE_PROGRESS = [25, 50, 75, 100]

_PLACEHOLDER_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">'
    '<rect width="640" height="360" rx="28" fill="#f4f0e7"/>'
    '<path d="M250 210c32-68 80-100 140-100 62 0 110 38 140 110" fill="none" stroke="#cfc6b4" stroke-width="4" stroke-linecap="round"/>'
    '<circle cx="283" cy="220" r="8" fill="#b9af9b"/><circle cx="438" cy="142" r="8" fill="#b9af9b"/>'
    '<text x="320" y="276" text-anchor="middle" font-family="system-ui,sans-serif" font-size="22" fill="#7f7769">WishBoard snapshot</text>'
    "</svg>"
)
PLACEHOLDER_THUMBNAIL = "data:image/svg+xml;base64," + base64.b64encode(_PLACEHOLDER_SVG.encode("utf-8")).decode("ascii")


def sse_encode(event: str, data: dict[str, Any]) -> str:
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"), default=str)
    return f"event: {event}\ndata: {payload}\n\n"


class GenerationService:
    def __init__(
        self,
        settings: Settings,
        repository: SnapshotRepository,
        vision_client: VisionClient | None = None,
    ) -> None:
        self.settings = settings
        self.repository = repository
        self.vision_client = vision_client or VisionClient(settings)

    def preflight(self, request: GenerateRequest, mode: str) -> None:
        validate_image_data_url(request.image, self.settings.max_image_bytes, field="画布图片")
        validate_image_data_url(request.thumbnail, self.settings.max_thumbnail_bytes, field="缩略图")

        board_size = len(
            json.dumps(request.board.model_dump(), ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        )
        if board_size > self.settings.max_board_bytes:
            raise WishBoardError(
                "画布数据过大，无法处理。",
                code="board_too_large",
                status_code=413,
                hint="请清空部分内容，或拆分成更小的白板。",
            )

        if mode == "demo":
            preset_id = request.preset_id or request.board.preset_id
            preset = PRESET_BY_ID.get(preset_id) if preset_id else None
            if preset is None:
                raise WishBoardError(
                    "DEMO 模式需要先选择一个内置灵感白板。",
                    code="demo_preset_required",
                    status_code=400,
                    hint="点击顶部任意示例加载手绘案例，或切换到 LIVE 模式处理自由画布。",
                )
            if preset["action"] != request.action:
                expected = preset["action_label"]
                raise WishBoardError(
                    f"「{preset['title']}」示例对应的是「{expected}」。",
                    code="demo_action_mismatch",
                    status_code=400,
                    hint=f"请点击中间的「{expected}」按钮，或先切换到 LIVE 模式再处理任意画布。",
                )
        elif mode == "live":
            if not self.settings.live_available:
                raise WishBoardError(
                    "LIVE 模式缺少视觉模型 API Key。",
                    code="missing_api_key",
                    status_code=409,
                    hint="请在 .env 中配置 OPENAI_API_KEY 并重启，或切回 DEMO 模式。",
                )
            if not request.image:
                raise WishBoardError(
                    "LIVE 模式需要画布图片。",
                    code="missing_image",
                    status_code=422,
                    hint="前端会把左侧画布导出为 PNG 后再提交。",
                )
        else:
            raise WishBoardError("未知的生成模式。", code="invalid_mode", status_code=400)

    async def collect_result(self, request: GenerateRequest, mode: str) -> dict[str, Any]:
        result: dict[str, Any] | None = None
        async for event, data in self.stream(request, mode, delay_override_ms=0):
            if event == "error":
                raise WishBoardError(
                    str(data.get("message") or "生成失败。"),
                    code=str(data.get("code") or "generation_failed"),
                    status_code=int(data.get("status_code") or 502),
                    hint=data.get("hint"),
                )
            if event == "result":
                result = data
        if result is None:
            raise WishBoardError("生成过程意外结束，请重试。", code="empty_generation", status_code=502)
        return result

    async def stream(
        self,
        request: GenerateRequest,
        mode: str,
        *,
        delay_override_ms: int | None = None,
    ) -> AsyncIterator[tuple[str, dict[str, Any]]]:
        self.preflight(request, mode)

        request_id = f"req_{uuid.uuid4().hex[:12]}"
        started = time.perf_counter()
        base_delay = (
            self.settings.demo_stage_delay_ms if mode == "demo" else self.settings.live_stage_delay_ms
        )
        stage_delay = max(0, delay_override_ms if delay_override_ms is not None else base_delay) / 1000
        durations: list[int] = []
        normalized: dict[str, Any] | None = None
        vision_output = None
        demo_payload: dict[str, Any] | None = None

        def elapsed_ms() -> int:
            return int((time.perf_counter() - started) * 1000)

        yield "meta", {
            "request_id": request_id,
            "mode": mode,
            "action": request.action,
            "action_label": ACTION_META[request.action]["label"],
            "stages": [{"stage": stage, "label": label} for stage, label in STAGE_DEFS],
            "started_at": utc_now_iso(),
        }

        try:
            for index, (stage, label) in enumerate(STAGE_DEFS):
                stage_started = time.perf_counter()
                yield "stage", {
                    "stage": stage,
                    "label": label,
                    "status": "active",
                    "index": index,
                    "progress": ACTIVE_PROGRESS[index],
                    "elapsed_ms": elapsed_ms(),
                }
                await asyncio.sleep(stage_delay)

                if stage == "vision" and mode == "live":
                    assert request.image is not None
                    vision_output = await self.vision_client.generate(request.action, request.image)

                if stage == "compose":
                    try:
                        if mode == "demo":
                            demo_payload = load_demo_case(request.action)
                            normalized = normalize_action_output(request.action, demo_payload)
                        else:
                            if vision_output is None:
                                raise OutputParseError("视觉模型没有返回内容。")
                            normalized = normalize_action_output(request.action, vision_output.data)
                    except OutputParseError as exc:
                        raise WishBoardError(
                            f"模型结果校验失败：{exc}",
                            code="output_validation_failed",
                            status_code=502,
                            hint="已自动重试解析；如果问题持续，请再试一次或更换视觉模型。",
                        ) from exc

                durations.append(int((time.perf_counter() - stage_started) * 1000))
                yield "stage", {
                    "stage": stage,
                    "label": label,
                    "status": "done",
                    "index": index,
                    "progress": DONE_PROGRESS[index],
                    "elapsed_ms": elapsed_ms(),
                }

            if normalized is None:
                raise WishBoardError("没有可用的生成结果。", code="empty_generation", status_code=502)

            if mode == "demo":
                usage = demo_usage(self.settings, request.action, DEMO_USAGE[request.action])
                model_name = "WishBoard Demo Engine"
            else:
                assert vision_output is not None
                usage = estimate_usage(
                    self.settings,
                    vision_output.usage,
                    prompt=request.action,
                    raw_output=vision_output.raw,
                )
                model_name = vision_output.model or self.settings.effective_model

            total_elapsed = elapsed_ms()
            stages = [
                StageRecord(stage=stage, label=label, status="done", duration_ms=durations[index])
                for index, (stage, label) in enumerate(STAGE_DEFS)
            ]
            metrics = Metrics(
                elapsed_ms=total_elapsed,
                input_tokens=int(usage["input_tokens"]),
                output_tokens=int(usage["output_tokens"]),
                total_tokens=int(usage["total_tokens"]),
                estimated_cost_usd=float(usage["estimated_cost_usd"]),
                usage_estimated=bool(usage.get("usage_estimated", False)),
                cost_is_estimate=True,
            )
            snapshot_id = new_snapshot_id()
            created_at = utc_now_iso()
            result = GenerationResult(
                request_id=request_id,
                action=request.action,
                action_label=ACTION_META[request.action]["label"],
                mode=mode,  # type: ignore[arg-type]
                title=normalized["title"],
                summary=normalized["summary"],
                preview_type=normalized["preview_type"],
                payload=normalized["payload"],
                source=normalized["source"],
                filename=normalized["filename"],
                mime_type=normalized["mime_type"],
                metrics=metrics,
                stages=stages,
                snapshot_id=snapshot_id,
                created_at=created_at,
                model=model_name,
            )

            thumbnail = request.thumbnail or PLACEHOLDER_THUMBNAIL
            archive_error: str | None = None
            try:
                self.repository.create(
                    snapshot_id=snapshot_id,
                    title=normalized["title"][:120],
                    action=request.action,
                    mode=mode,
                    preset_id=request.preset_id or request.board.preset_id,
                    thumbnail=thumbnail,
                    result=result.model_dump(mode="json"),
                    board=request.board.model_dump(mode="json"),
                    created_at=created_at,
                )
            except Exception:
                logger.exception("Failed to archive generation snapshot %s", snapshot_id)
                result.snapshot_id = None
                archive_error = "结果已生成，但写入快照库失败；你仍可复制或导出当前结果。"
                result.notice = archive_error

            result_data = result.model_dump(mode="json")
            if archive_error:
                result_data["notice"] = archive_error
            yield "result", result_data
            yield "done", {
                "request_id": request_id,
                "snapshot_id": result.snapshot_id,
                "elapsed_ms": elapsed_ms(),
            }

        except WishBoardError as error:
            logger.info("Generation failed (%s): %s", error.code, error.message)
            yield "error", {
                **error.to_dict(),
                "status_code": error.status_code,
                "request_id": request_id,
            }
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Unexpected generation failure")
            yield "error", {
                "code": "internal_error",
                "message": "生成时发生意外错误，请稍后重试。",
                "hint": "若问题持续，请查看服务端日志。",
                "status_code": 500,
                "request_id": request_id,
            }
