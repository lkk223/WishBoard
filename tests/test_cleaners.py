"""Strict parsing, output cleaning and XSS-hardening tests."""

from __future__ import annotations

import pytest

from app.cleaners import (
    OutputParseError,
    clean_latex,
    clean_mermaid,
    extract_json_object,
    harden_html,
    normalize_action_output,
)


def test_extract_json_from_fenced_block():
    raw = 'Here is the result:\n```json\n{"title": "ok", "html": "<p>hi</p>"}\n```\nEnjoy.'
    assert extract_json_object(raw) == {"title": "ok", "html": "<p>hi</p>"}


def test_extract_json_from_surrounding_prose_and_nested_braces():
    raw = 'prefix {"title":"t","payload":{"a":{"b":1}},"note":"a } brace"} suffix'
    parsed = extract_json_object(raw)
    assert parsed["payload"]["a"]["b"] == 1
    assert parsed["note"] == "a } brace"


def test_extract_json_rejects_invalid_output():
    with pytest.raises(OutputParseError):
        extract_json_object("I cannot produce JSON today.")


def test_extract_json_does_not_silently_repair_trailing_commas():
    with pytest.raises(OutputParseError):
        extract_json_object('{"title": "broken",}')


def test_harden_html_adds_csp_and_keeps_inline_interaction():
    raw = "<!DOCTYPE html><html><head><title>x</title></head><body><script>document.title='x'</script></body></html>"
    html = harden_html(raw)
    assert html.startswith("<!DOCTYPE html>")
    assert "Content-Security-Policy" in html
    assert "connect-src 'none'" in html
    assert "form-action 'none'" in html
    assert "<script>document.title='x'</script>" in html


def test_harden_html_strips_external_scripts_links_and_base():
    raw = (
        '<html><head><base href="https://evil.example/">'
        '<link rel="stylesheet" href="https://evil.example/x.css">'
        '<script src="https://evil.example/x.js"></script></head>'
        '<body><h1>Safe</h1><script>const a = 1;</script></body></html>'
    )
    html = harden_html(raw)
    assert "evil.example/x.js" not in html
    assert "evil.example/x.css" not in html
    assert "<base" not in html
    assert "const a = 1" in html
    assert "Content-Security-Policy" in html


def test_harden_html_replaces_model_supplied_csp_and_refresh():
    raw = (
        "<html><head>"
        '<meta http-equiv="Content-Security-Policy" content="default-src *; script-src *">'
        '<meta http-equiv=refresh content="0;url=https://evil.example">'
        "</head><body><h1>Untrusted</h1></body></html>"
    )
    html = harden_html(raw)
    assert "default-src *" not in html
    assert "evil.example" not in html
    assert html.count("Content-Security-Policy") == 1
    assert _CSP_MARKER in html
    assert html.index("Content-Security-Policy") < html.index("Untrusted")


_CSP_MARKER = "default-src 'none'"


def test_harden_html_wraps_fragment():
    html = harden_html("<button onclick=\"this.textContent='yes'\">Go</button>")
    assert "<html" in html
    assert "<body>" in html
    assert "Content-Security-Policy" in html


def test_clean_latex_strips_delimiters_and_fences():
    assert clean_latex("$$\nA = P(1+r)^t\n$$") == "A = P(1+r)^t"
    assert clean_latex("```latex\n\\frac{1}{2}\n```") == "\\frac{1}{2}"
    assert clean_latex("\\[ x^2 \\]") == "x^2"


def test_clean_latex_rejects_blank():
    with pytest.raises(OutputParseError):
        clean_latex("$$$$")


def test_clean_mermaid_strips_fences_click_and_init():
    raw = """```mermaid
%%{init: {"theme":"dark"}}%%
flowchart TD
    A[Start] --> B[End]
    click A "javascript:alert(1)"
```
"""
    cleaned = clean_mermaid(raw)
    assert cleaned.startswith("flowchart TD")
    assert "click" not in cleaned.lower()
    assert "javascript:" not in cleaned.lower()
    assert "%%{" not in cleaned


def test_clean_mermaid_wraps_plain_edges():
    cleaned = clean_mermaid("A --> B")
    assert cleaned.startswith("flowchart TD")


def test_clean_mermaid_rejects_empty():
    with pytest.raises(OutputParseError):
        clean_mermaid("   ")


def test_normalize_ui_requires_html():
    with pytest.raises(OutputParseError):
        normalize_action_output("ui", {"title": "x", "summary": "y"})


def test_normalize_math_builds_markdown_when_missing():
    output = normalize_action_output(
        "math",
        {
            "title": "Compound interest",
            "summary": "Solve it.",
            "latex": "A=P(1+r)^t",
            "answer": "A\\approx 2",
            "steps": [{"title": "Step", "latex": "1+1=2", "explanation": "because"}],
            "assumptions": ["annual compounding"],
        },
    )
    assert output["preview_type"] == "math"
    assert output["payload"]["answer"] == "A\\approx 2"
    assert "Compound interest" in output["source"]
    assert "## 推导过程" in output["source"]


def test_normalize_notes_builds_markdown_from_structured_fields():
    output = normalize_action_output(
        "notes",
        {
            "title": "Minutes",
            "summary": "A short meeting.",
            "background": "We met.",
            "conclusions": ["Ship it"],
            "actions": [{"owner": "Lin", "task": "Prototype", "due": "Friday"}],
        },
    )
    markdown = output["payload"]["markdown"]
    assert "## 背景" in markdown
    assert "| 负责人 | 行动项 | 截止时间 |" in markdown
    assert "Lin" in markdown
    assert output["payload"]["action_count"] == 1


def test_normalize_diagram_rejects_missing_mermaid():
    with pytest.raises(OutputParseError):
        normalize_action_output("diagram", {"title": "x"})


def test_html_removes_meta_refresh():
    html = harden_html(
        '<html><head><meta http-equiv="refresh" content="0; url=https://evil.example"></head><body>ok</body></html>'
    )
    assert "http-equiv=\"refresh\"" not in html.lower()
    assert "evil.example" not in html


def test_normalize_ui_escapes_nothing_but_hardens_external_assets():
    raw = (
        "<html><head></head><body>hello</body>"
        '<script src="https://evil.example/exfiltrate.js"></script></html>'
    )
    output = normalize_action_output("ui", {"html": raw, "title": "Page"})
    stored = output["payload"]["html"]
    assert "evil.example" not in stored
    assert "Content-Security-Policy" in stored
    assert output["source"] == stored


def test_normalize_diagram_notes_are_limited_to_strings():
    output = normalize_action_output(
        "diagram",
        {
            "title": "Diagram",
            "mermaid": "flowchart TD\nA --> B",
            "notes": ["one", {"text": "two"}, 42],
        },
    )
    assert output["payload"]["notes"] == ["one", "two"]
