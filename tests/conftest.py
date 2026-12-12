"""Shared pytest fixtures for WishBoard."""

from __future__ import annotations

import json
import secrets
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

TINY_PNG = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR9sAAAAASUVORK5CYII="
)

PRESET_ACTIONS = {
    "ui": "sketch-to-ui",
    "math": "math-compound",
    "diagram": "rough-to-architecture",
    "notes": "sticky-to-minutes",
}


def fake_api_key() -> str:
    """A process-local, non-production token for tests that never call the network."""
    return secrets.token_urlsafe(24)


def make_settings(tmp_path: Path, **overrides) -> Settings:
    values = {
        "demo_mode": True,
        "openai_api_key": "",
        "database_path": tmp_path / "wishboard-test.db",
        "demo_stage_delay_ms": 0,
        "live_stage_delay_ms": 0,
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)


@pytest.fixture()
def settings(tmp_path: Path) -> Settings:
    return make_settings(tmp_path)


@pytest.fixture()
def live_settings(tmp_path: Path) -> Settings:
    return make_settings(
        tmp_path,
        demo_mode=False,
        openai_api_key=fake_api_key(),
        openai_max_retries=0,
    )


@pytest.fixture()
def app(settings: Settings):
    application = create_app(settings)
    yield application


@pytest.fixture()
def client(app):
    with TestClient(app) as test_client:
        yield test_client


def board_payload(preset_id: str | None = None) -> dict:
    return {
        "elements": [
            {
                "id": "test-stroke",
                "kind": "stroke",
                "tool": "pen",
                "points": [[10, 10], [40, 25], [80, 20]],
                "color": "#24231f",
                "width": 2,
                "opacity": 1,
            }
        ],
        "view": {"zoom": 1, "panX": 0, "panY": 0},
        "preset_id": preset_id,
        "title": "pytest board",
    }


def generate_payload(action: str, *, include_image: bool = False) -> dict:
    preset_id = PRESET_ACTIONS[action]
    payload = {
        "action": action,
        "preset_id": preset_id,
        "thumbnail": TINY_PNG,
        "board": board_payload(preset_id),
    }
    if include_image:
        payload["image"] = TINY_PNG
    return payload


def parse_sse(raw: str) -> list[dict]:
    events = []
    for block in raw.replace("\r\n", "\n").strip().split("\n\n"):
        if not block.strip():
            continue
        event = "message"
        data_lines = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event = line[6:].strip()
            elif line.startswith("data:"):
                data_lines.append(line[5:].strip())
        if data_lines:
            events.append({"event": event, "data": json.loads("\n".join(data_lines))})
    return events
