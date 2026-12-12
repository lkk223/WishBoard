"""API contract tests: health, demo generation, SSE, snapshots and mode."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.llm import VisionResult
from app.main import create_app

from .conftest import (
    TINY_PNG,
    board_payload,
    fake_api_key,
    generate_payload,
    make_settings,
    parse_sse,
)


def test_health_reports_demo_mode(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["mode"] == "demo"
    assert payload["demo_available"] is True
    assert payload["live_available"] is False
    assert payload["presets"] == 4
    assert payload["snapshots"] == 0


def test_config_never_exposes_credentials(client):
    response = client.get("/api/config")
    assert response.status_code == 200
    payload = response.json()
    assert payload["mode"] == "demo"
    assert payload["live_available"] is False
    assert payload["presets_count"] == 4
    assert payload["actions"]["ui"] == "生成交互原型"
    assert "api_key" not in payload
    assert "openai" not in payload


def test_presets_list_and_lookup(client):
    listing = client.get("/api/presets")
    assert listing.status_code == 200
    assert listing.json()["count"] == 4
    assert {item["action"] for item in listing.json()["items"]} == {"ui", "math", "diagram", "notes"}

    preset = client.get("/api/presets/math-compound")
    assert preset.status_code == 200
    assert preset.json()["action"] == "math"

    missing = client.get("/api/presets/nope")
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "preset_not_found"


def test_index_and_favicon_are_served(client):
    index = client.get("/")
    assert index.status_code == 200
    assert "WishBoard" in index.text
    # The product has no chat composer: the only editable text lives in notes
    # and small dialogs, which are created by JavaScript after a gesture.
    assert "<textarea" not in index.text.lower()
    assert 'id="chat' not in index.text.lower()
    assert "没有聊天框" in index.text
    assert client.get("/favicon.svg").status_code == 200


@pytest.mark.parametrize("action", ["ui", "math", "diagram", "notes"])
def test_each_demo_action_generates_and_archives(client, action):
    response = client.post("/api/generate", json=generate_payload(action))
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["action"] == action
    assert payload["mode"] == "demo"
    assert payload["preview_type"] == {
        "ui": "html",
        "math": "math",
        "diagram": "diagram",
        "notes": "markdown",
    }[action]
    assert payload["title"]
    assert payload["summary"]
    assert payload["source"]
    assert payload["metrics"]["total_tokens"] > 0
    assert payload["metrics"]["estimated_cost_usd"] > 0
    assert len(payload["stages"]) == 4
    assert all(stage["status"] == "done" for stage in payload["stages"])
    assert payload["snapshot_id"].startswith("snap_")

    snapshots = client.get("/api/snapshots").json()
    assert snapshots["total"] == 1
    assert snapshots["items"][0]["action"] == action
    assert snapshots["items"][0]["thumbnail"].startswith("data:image/")


def test_demo_outputs_are_sanitised(client):
    html = client.post("/api/generate", json=generate_payload("ui")).json()
    example = html["payload"]["html"]
    assert "Content-Security-Policy" in example
    assert "default-src 'none'" in example
    assert "script-src 'unsafe-inline'" in example
    assert "allow-scripts" not in example  # sandbox lives on the iframe, not in HTML

    math = client.post("/api/generate", json=generate_payload("math")).json()
    assert "\\frac" in math["payload"]["latex"]
    assert math["payload"]["steps"]

    diagram = client.post("/api/generate", json=generate_payload("diagram")).json()
    assert diagram["payload"]["mermaid"].startswith("flowchart")
    assert "click" not in diagram["payload"]["mermaid"].lower()

    notes = client.post("/api/generate", json=generate_payload("notes")).json()
    assert "行动项" in notes["payload"]["markdown"]
    assert notes["payload"]["action_count"] >= 1


def test_demo_requires_matching_preset(client):
    missing = client.post(
        "/api/generate",
        json={
            "action": "ui",
            "board": board_payload(None),
        },
    )
    assert missing.status_code == 400
    assert missing.json()["error"]["code"] == "demo_preset_required"

    mismatch = client.post(
        "/api/generate",
        json={
            "action": "ui",
            "preset_id": "math-compound",
            "board": board_payload("math-compound"),
        },
    )
    assert mismatch.status_code == 400
    assert mismatch.json()["error"]["code"] == "demo_action_mismatch"


def test_invalid_image_is_rejected(client):
    payload = generate_payload("ui")
    payload["thumbnail"] = "data:image/png;base64,not-valid-base64"
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_image"


def test_unknown_action_is_validation_error(client):
    response = client.post(
        "/api/generate",
        json={"action": "video", "preset_id": "sketch-to-ui", "board": board_payload()},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_sse_streams_meta_stages_result_and_done(client):
    with client.stream("POST", "/api/generate/stream", json=generate_payload("math")) as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        raw = "".join(response.iter_text())

    events = parse_sse(raw)
    names = [event["event"] for event in events]
    assert names[0] == "meta"
    assert names.count("stage") == 8
    assert names[-2:] == ["result", "done"]
    stage_events = [event["data"] for event in events if event["event"] == "stage"]
    assert [item["stage"] for item in stage_events[0:2]] == ["capture", "capture"]
    assert stage_events[0]["status"] == "active"
    assert any(item["status"] == "done" and item["progress"] == 100 for item in stage_events)
    result = next(event["data"] for event in events if event["event"] == "result")
    assert result["preview_type"] == "math"
    assert result["snapshot_id"].startswith("snap_")
    assert events[-1]["data"]["snapshot_id"] == result["snapshot_id"]
    assert client.get("/api/snapshots").json()["total"] == 1


def test_sse_rejects_bad_demo_action_before_streaming(client):
    response = client.post(
        "/api/generate/stream",
        json={"action": "math", "preset_id": "sketch-to-ui", "board": board_payload("sketch-to-ui")},
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "demo_action_mismatch"


def _create_manual_snapshot(client, title="Manual snapshot") -> dict:
    response = client.post(
        "/api/snapshots",
        json={
            "title": title,
            "action": "notes",
            "mode": "demo",
            "preset_id": "sticky-to-minutes",
            "thumbnail": TINY_PNG,
            "result": {"preview_type": "markdown", "source": "# hello", "payload": {"markdown": "# hello"}},
            "board": board_payload("sticky-to-minutes"),
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_snapshot_crud(client):
    created = _create_manual_snapshot(client)
    snapshot_id = created["id"]
    assert created["title"] == "Manual snapshot"
    assert created["board"]["elements"]

    listing = client.get("/api/snapshots?limit=10&offset=0")
    assert listing.status_code == 200
    assert listing.json()["total"] == 1
    assert listing.json()["items"][0]["id"] == snapshot_id

    detail = client.get(f"/api/snapshots/{snapshot_id}")
    assert detail.status_code == 200
    assert detail.json()["result"]["source"] == "# hello"

    renamed = client.patch(f"/api/snapshots/{snapshot_id}", json={"title": "Renamed archive"})
    assert renamed.status_code == 200
    assert renamed.json()["title"] == "Renamed archive"

    deleted = client.delete(f"/api/snapshots/{snapshot_id}")
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] == snapshot_id

    assert client.get(f"/api/snapshots/{snapshot_id}").status_code == 404
    assert client.delete(f"/api/snapshots/{snapshot_id}").status_code == 404
    assert client.get("/api/snapshots").json()["total"] == 0


def test_snapshot_validation_and_bad_thumbnail(client):
    response = client.post(
        "/api/snapshots",
        json={
            "title": "Bad",
            "action": "notes",
            "mode": "demo",
            "thumbnail": "https://example.com/tracker.png",
            "result": {"source": "x"},
            "board": board_payload(),
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_image"


def test_snapshot_rename_rejects_blank_title(client):
    created = _create_manual_snapshot(client)
    response = client.patch(f"/api/snapshots/{created['id']}", json={"title": "   "})
    assert response.status_code == 422


def test_mode_switch_to_live_without_key_is_blocked(client):
    response = client.post("/api/mode", json={"mode": "live"})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "live_unavailable"
    assert client.get("/api/config").json()["mode"] == "demo"

    back_to_demo = client.post("/api/mode", json={"mode": "demo"})
    assert back_to_demo.status_code == 200
    assert back_to_demo.json()["mode"] == "demo"


class FakeVisionClient:
    def __init__(self, *, fail: bool = False):
        self.fail = fail
        self.calls = 0

    async def generate(self, action: str, image_data_url: str) -> VisionResult:
        self.calls += 1
        if self.fail:
            from app.errors import LLMServiceError

            raise LLMServiceError("模拟模型故障", code="llm_provider_error", hint="请稍后重试。")
        return VisionResult(
            data={
                "title": "Live generated page",
                "summary": "Generated from the live model.",
                "html": "<!DOCTYPE html><html><head><title>x</title></head><body><h1>Live result</h1><script>document.body.dataset.ready='1'</script></body></html>",
                "design_notes": ["Sandboxed output"],
            },
            usage={"prompt_tokens": 1200, "completion_tokens": 600, "total_tokens": 1800},
            model="fake-vision",
            raw='{"title":"Live generated page"}',
        )


def _live_client(tmp_path, fail=False):
    settings = make_settings(
        tmp_path,
        demo_mode=False,
        openai_api_key=fake_api_key(),
        openai_max_retries=0,
    )
    application = create_app(settings)
    application.state.generation_service.vision_client = FakeVisionClient(fail=fail)
    return TestClient(application), application


def test_live_mode_generation_with_mocked_vision(tmp_path):
    client, application = _live_client(tmp_path)
    with client:
        switch = client.post("/api/mode", json={"mode": "live"})
        assert switch.status_code == 200
        response = client.post("/api/generate", json=generate_payload("ui", include_image=True))
        assert response.status_code == 200, response.text
        payload = response.json()
        assert payload["mode"] == "live"
        assert payload["model"] == "fake-vision"
        assert payload["metrics"]["total_tokens"] == 1800
        assert payload["metrics"]["input_tokens"] == 1200
        assert "Content-Security-Policy" in payload["payload"]["html"]
        assert application.state.generation_service.vision_client.calls == 1


def test_live_mode_requires_image(tmp_path):
    client, _application = _live_client(tmp_path)
    with client:
        client.post("/api/mode", json={"mode": "live"})
        payload = generate_payload("ui", include_image=False)
        response = client.post("/api/generate", json=payload)
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "missing_image"


def test_live_stream_error_event_is_friendly_and_not_archived(tmp_path):
    client, _application = _live_client(tmp_path, fail=True)
    with client:
        client.post("/api/mode", json={"mode": "live"})
        with client.stream("POST", "/api/generate/stream", json=generate_payload("ui", include_image=True)) as response:
            assert response.status_code == 200
            raw = "".join(response.iter_text())
        events = parse_sse(raw)
        error = next(event for event in events if event["event"] == "error")
        assert error["data"]["code"] == "llm_provider_error"
        assert "模拟模型故障" in error["data"]["message"]
        assert client.get("/api/snapshots").json()["total"] == 0


def test_legacy_manual_snapshot_result_is_returned_verbatim(client):
    marker = "unique-note-marker"
    response = client.post(
        "/api/snapshots",
        json={
            "title": "Odd but valid",
            "action": "notes",
            "mode": "live",
            "thumbnail": TINY_PNG,
            "result": {"preview_type": "markdown", "source": marker, "payload": {"markdown": marker}},
            "board": board_payload(),
        },
    )
    assert response.status_code == 201
    fetched = client.get(f"/api/snapshots/{response.json()['id']}").json()
    assert fetched["result"]["source"] == marker


def test_manual_snapshot_hardens_untrusted_html(client):
    raw_html = (
        '<html><head><meta http-equiv="Content-Security-Policy" content="default-src *">'
        '<script src="https://evil.example/exfiltrate.js"></script></head>'
        "<body><h1>Saved prototype</h1></body></html>"
    )
    response = client.post(
        "/api/snapshots",
        json={
            "title": "Untrusted HTML",
            "action": "ui",
            "mode": "demo",
            "thumbnail": TINY_PNG,
            "result": {
                "preview_type": "html",
                "source": raw_html,
                "payload": {"html": raw_html},
            },
            "board": board_payload("sketch-to-ui"),
        },
    )
    assert response.status_code == 201, response.text
    stored = response.json()["result"]
    assert "evil.example" not in stored["payload"]["html"]
    assert "default-src 'none'" in stored["payload"]["html"]
    assert stored["source"] == stored["payload"]["html"]
    assert "Content-Security-Policy" in stored["source"]


def test_manual_snapshot_rejects_unknown_preview_type(client):
    response = client.post(
        "/api/snapshots",
        json={
            "title": "Unknown",
            "action": "notes",
            "mode": "demo",
            "thumbnail": TINY_PNG,
            "result": {"preview_type": "javascript", "source": "alert(1)", "payload": {}},
            "board": board_payload(),
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_snapshot_result"


def test_health_returns_snapshot_count_after_generation(client):
    assert client.get("/api/health").json()["snapshots"] == 0
    client.post("/api/generate", json=generate_payload("diagram"))
    health = client.get("/api/health").json()
    assert health["snapshots"] == 1
