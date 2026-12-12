"""WishBoard FastAPI application."""

from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .cleaners import ACTION_META, OutputParseError, clean_mermaid, harden_html
from .config import Settings, get_settings
from .db import SnapshotRepository, new_snapshot_id
from .demo import PRESET_BY_ID, PRESETS
from .errors import WishBoardError
from .generation import PLACEHOLDER_THUMBNAIL, GenerationService, sse_encode
from .models import (
    GenerateRequest,
    GenerationResult,
    ModeUpdate,
    SnapshotCreate,
    SnapshotDetail,
    SnapshotList,
    SnapshotUpdate,
)
from .security import validate_image_data_url

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("wishboard")

STATIC_DIR = Path(__file__).resolve().parent / "static"
INDEX_FILE = STATIC_DIR / "index.html"


def _initial_mode(settings: Settings) -> str:
    if settings.demo_mode:
        return "demo"
    return "live" if settings.live_available else "demo"


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    repository = SnapshotRepository(settings.database_file)
    generator = GenerationService(settings, repository)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        repository.init_db()
        logger.info(
            "WishBoard ready | mode=%s | demo_available=true | live_available=%s | db=%s",
            app.state.current_mode,
            settings.live_available,
            settings.database_file,
        )
        yield

    app = FastAPI(
        title="WishBoard API",
        description="Draw on the left, get usable results on the right. No chat box required.",
        version=settings.app_version,
        lifespan=lifespan,
        docs_url="/docs",
        redoc_url=None,
        openapi_url="/openapi.json",
    )
    app.state.settings = settings
    app.state.current_mode = _initial_mode(settings)
    app.state.repository = repository
    app.state.generation_service = generator

    # ------------------------------------------------------------------ errors
    @app.exception_handler(WishBoardError)
    async def wishboard_error_handler(_request: Request, exc: WishBoardError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"error": exc.to_dict()})

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
        details = []
        for error in exc.errors()[:6]:
            details.append(
                {
                    "field": ".".join(str(part) for part in error.get("loc", []) if part != "body"),
                    "message": error.get("msg", "参数不合法"),
                }
            )
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": "validation_error",
                    "message": "请求参数不合法。",
                    "hint": "请检查生成动作、画布数据或快照字段。",
                    "details": details,
                }
            },
        )

    # -------------------------------------------------------------- middleware
    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=(), clipboard-write=(self), fullscreen=(self)",
        )
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        elif request.url.path.startswith("/static/"):
            response.headers.setdefault("Cache-Control", "no-cache")
        return response

    # ------------------------------------------------------------------- pages
    @app.get("/", include_in_schema=False)
    async def index() -> FileResponse:
        return FileResponse(INDEX_FILE, media_type="text/html; charset=utf-8")

    @app.get("/favicon.svg", include_in_schema=False)
    async def favicon() -> FileResponse:
        return FileResponse(STATIC_DIR / "favicon.svg", media_type="image/svg+xml")

    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

    # -------------------------------------------------------------------- meta
    @app.get("/api/health", tags=["system"])
    async def health(request: Request) -> JSONResponse:
        try:
            snapshot_count = repository.count()
        except Exception:
            logger.exception("Database health check failed")
            return JSONResponse(
                status_code=503,
                content={
                    "status": "degraded",
                    "app": settings.app_name,
                    "version": settings.app_version,
                    "error": "database_unavailable",
                },
            )
        return JSONResponse(
            {
                "status": "ok",
                "app": settings.app_name,
                "version": settings.app_version,
                "mode": request.app.state.current_mode,
                "demo_available": True,
                "live_available": settings.live_available,
                "snapshots": snapshot_count,
                "presets": len(PRESETS),
            }
        )

    @app.get("/api/config", tags=["system"])
    async def config(request: Request) -> dict[str, Any]:
        mode = request.app.state.current_mode
        payload = settings.public_config(mode=mode)
        payload["presets_count"] = len(PRESETS)
        payload["actions"] = {key: value["label"] for key, value in ACTION_META.items()}
        return payload

    @app.post("/api/mode", tags=["system"])
    async def set_mode(body: ModeUpdate, request: Request) -> dict[str, Any]:
        if body.mode == "live" and not settings.live_available:
            raise WishBoardError(
                "LIVE 模式尚不可用：服务端没有配置 API Key。",
                code="live_unavailable",
                status_code=409,
                hint="在项目 .env 中设置 OPENAI_API_KEY 后重启服务，再点击 LIVE。",
            )
        request.app.state.current_mode = body.mode
        payload = settings.public_config(mode=body.mode)
        payload["presets_count"] = len(PRESETS)
        payload["actions"] = {key: value["label"] for key, value in ACTION_META.items()}
        return payload

    @app.get("/api/presets", tags=["presets"])
    async def list_presets() -> dict[str, Any]:
        return {"items": PRESETS, "count": len(PRESETS)}

    @app.get("/api/presets/{preset_id}", tags=["presets"])
    async def get_preset(preset_id: str) -> dict[str, Any]:
        preset = PRESET_BY_ID.get(preset_id)
        if preset is None:
            raise WishBoardError("找不到这个预设案例。", code="preset_not_found", status_code=404)
        return preset

    # --------------------------------------------------------------- generation
    @app.post("/api/generate", response_model=GenerationResult, tags=["generation"])
    async def generate(body: GenerateRequest, request: Request) -> JSONResponse:
        mode = request.app.state.current_mode
        generator.preflight(body, mode)
        result = await generator.collect_result(body, mode)
        return JSONResponse(content=result)

    @app.post(
        "/api/generate/stream",
        tags=["generation"],
        responses={200: {"content": {"text/event-stream": {}}}},
    )
    async def generate_stream(body: GenerateRequest, request: Request) -> StreamingResponse:
        mode = request.app.state.current_mode
        # Fail before the SSE stream starts so ordinary HTTP errors are useful.
        generator.preflight(body, mode)

        async def event_stream():
            async for event, data in generator.stream(body, mode):
                yield sse_encode(event, data)

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache, no-transform",
                "X-Accel-Buffering": "no",
                "Connection": "keep-alive",
            },
        )

    # ---------------------------------------------------------------- snapshots
    def _sanitize_manual_result(result: dict[str, Any]) -> dict[str, Any]:
        """Treat a manually posted snapshot result as untrusted model output.

        Auto-created snapshots are already cleaned by the generation pipeline,
        but the public snapshot endpoint can also receive arbitrary JSON.
        """
        preview_type = result.get("preview_type")
        if preview_type not in {"html", "math", "diagram", "markdown"}:
            raise WishBoardError(
                "快照结果的 preview_type 不合法。",
                code="invalid_snapshot_result",
                status_code=422,
            )
        if not isinstance(result.get("payload"), dict):
            raise WishBoardError(
                "快照结果缺少 payload。",
                code="invalid_snapshot_result",
                status_code=422,
            )
        cleaned = dict(result)
        payload = dict(result["payload"])
        cleaned["payload"] = payload
        try:
            if preview_type == "html":
                html = harden_html(payload.get("html") or payload.get("code"))
                payload["html"] = html
                # The source tab, export and new-window preview must all use the
                # same hardened document.
                cleaned["source"] = html
            elif preview_type == "diagram":
                mermaid = clean_mermaid(payload.get("mermaid") or payload.get("code"))
                payload["mermaid"] = mermaid
                cleaned["source"] = mermaid
            elif preview_type == "math":
                payload["latex"] = str(payload.get("latex") or "")[:8000]
            elif preview_type == "markdown":
                payload["markdown"] = str(payload.get("markdown") or "")[:80_000]
        except OutputParseError as exc:
            raise WishBoardError(
                f"快照结果未通过安全清洗：{exc}",
                code="invalid_snapshot_result",
                status_code=422,
            ) from exc
        return cleaned

    def _detail_or_404(snapshot_id: str) -> dict[str, Any]:
        snapshot = repository.get(snapshot_id)
        if snapshot is None:
            raise WishBoardError(
                "快照不存在，可能已经被删除。",
                code="snapshot_not_found",
                status_code=404,
            )
        return snapshot

    @app.get("/api/snapshots", response_model=SnapshotList, tags=["snapshots"])
    async def list_snapshots(
        limit: int = Query(default=40, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> dict[str, Any]:
        items, total = repository.list(limit=limit, offset=offset)
        return {"items": items, "total": total, "limit": limit, "offset": offset}

    @app.post("/api/snapshots", response_model=SnapshotDetail, status_code=201, tags=["snapshots"])
    async def create_snapshot(body: SnapshotCreate) -> dict[str, Any]:
        validate_image_data_url(body.thumbnail, settings.max_thumbnail_bytes, field="缩略图")
        board_size = len(
            json.dumps(body.board.model_dump(), ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        )
        if board_size > settings.max_board_bytes:
            raise WishBoardError(
                "画布数据过大，无法保存快照。",
                code="board_too_large",
                status_code=413,
            )
        sanitized_result = _sanitize_manual_result(body.result)
        result_json = json.dumps(sanitized_result, ensure_ascii=False)
        if len(result_json.encode("utf-8")) > 1_500_000:
            raise WishBoardError(
                "生成结果过大，无法保存快照。",
                code="result_too_large",
                status_code=413,
            )
        snapshot_id = new_snapshot_id()
        repository.create(
            snapshot_id=snapshot_id,
            title=body.title,
            action=body.action,
            mode=body.mode,
            preset_id=body.preset_id,
            thumbnail=body.thumbnail or PLACEHOLDER_THUMBNAIL,
            result=sanitized_result,
            board=body.board.model_dump(mode="json"),
        )
        return _detail_or_404(snapshot_id)

    @app.get("/api/snapshots/{snapshot_id}", response_model=SnapshotDetail, tags=["snapshots"])
    async def get_snapshot(snapshot_id: str) -> dict[str, Any]:
        return _detail_or_404(snapshot_id)

    @app.patch("/api/snapshots/{snapshot_id}", response_model=SnapshotDetail, tags=["snapshots"])
    async def rename_snapshot(snapshot_id: str, body: SnapshotUpdate) -> dict[str, Any]:
        updated = repository.update_title(snapshot_id, body.title)
        if updated is None:
            raise WishBoardError("快照不存在，可能已经被删除。", code="snapshot_not_found", status_code=404)
        return updated

    @app.delete("/api/snapshots/{snapshot_id}", tags=["snapshots"])
    async def delete_snapshot(snapshot_id: str) -> dict[str, Any]:
        if not repository.delete(snapshot_id):
            raise WishBoardError("快照不存在，可能已经被删除。", code="snapshot_not_found", status_code=404)
        return {"ok": True, "deleted": snapshot_id}

    return app


app = create_app()
