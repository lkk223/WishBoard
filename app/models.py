"""Pydantic v2 request/response contracts."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

Action = Literal["ui", "math", "diagram", "notes"]
Mode = Literal["demo", "live"]
PreviewType = Literal["html", "math", "diagram", "markdown"]


class BoardPayload(BaseModel):
    """The serialisable drawing, stored with every snapshot for restore."""

    elements: list[dict[str, Any]] = Field(default_factory=list, max_length=500)
    view: dict[str, float] = Field(default_factory=dict)
    preset_id: str | None = Field(default=None, max_length=80)
    title: str | None = Field(default=None, max_length=120)


class GenerateRequest(BaseModel):
    action: Action
    preset_id: str | None = Field(default=None, max_length=80)
    image: str | None = Field(default=None, max_length=16_000_000)
    thumbnail: str | None = Field(default=None, max_length=5_000_000)
    board: BoardPayload = Field(default_factory=BoardPayload)


class Metrics(BaseModel):
    elapsed_ms: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    usage_estimated: bool = False
    cost_is_estimate: bool = True


class StageRecord(BaseModel):
    stage: str
    label: str
    status: str = "done"
    duration_ms: int = 0


class GenerationResult(BaseModel):
    request_id: str
    action: Action
    action_label: str
    mode: Mode
    title: str
    summary: str
    preview_type: PreviewType
    payload: dict[str, Any]
    source: str
    filename: str
    mime_type: str
    metrics: Metrics
    stages: list[StageRecord]
    snapshot_id: str | None = None
    created_at: str
    model: str | None = None
    notice: str | None = None


class SnapshotCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    action: Action
    mode: Mode
    preset_id: str | None = Field(default=None, max_length=80)
    thumbnail: str | None = Field(default=None, max_length=5_000_000)
    result: dict[str, Any]
    board: BoardPayload = Field(default_factory=BoardPayload)

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("标题不能为空")
        return value


class SnapshotUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=120)

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("标题不能为空")
        return value


class SnapshotSummary(BaseModel):
    id: str
    title: str
    action: Action
    mode: Mode
    preset_id: str | None = None
    thumbnail: str | None = None
    action_label: str
    created_at: str


class SnapshotDetail(SnapshotSummary):
    result: dict[str, Any]
    board: dict[str, Any]


class SnapshotList(BaseModel):
    items: list[SnapshotSummary]
    total: int
    limit: int
    offset: int


class ModeUpdate(BaseModel):
    mode: Mode
