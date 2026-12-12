"""Defensive parsing and normalisation for model output.

The visual model is treated as untrusted input: JSON is parsed strictly, HTML
receives a restrictive CSP and is rendered in a sandboxed iframe, LaTeX is
typeset with trust disabled, and Mermaid is stripped of active directives.
"""

from __future__ import annotations

import json
import re
from html import escape
from typing import Any

MAX_HTML_CHARS = 260_000
MAX_LATEX_CHARS = 8_000
MAX_MERMAID_CHARS = 24_000
MAX_MARKDOWN_CHARS = 80_000

ALLOWED_ACTIONS = ("ui", "math", "diagram", "notes")

ACTION_META: dict[str, dict[str, str]] = {
    "ui": {
        "label": "生成交互原型",
        "preview_type": "html",
        "filename": "wishboard-prototype.html",
        "mime_type": "text/html",
    },
    "math": {
        "label": "识别公式并演算",
        "preview_type": "math",
        "filename": "wishboard-math.md",
        "mime_type": "text/markdown",
    },
    "diagram": {
        "label": "整理为标准图表",
        "preview_type": "diagram",
        "filename": "wishboard-diagram.mmd",
        "mime_type": "text/plain",
    },
    "notes": {
        "label": "沉淀为会议纪要",
        "preview_type": "markdown",
        "filename": "wishboard-minutes.md",
        "mime_type": "text/markdown",
    },
}

_CSP = (
    "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; "
    "script-src 'unsafe-inline'; font-src data:; media-src data:; "
    "connect-src 'none'; form-action 'none'; base-uri 'none'"
)


class OutputParseError(ValueError):
    """Raised when a model response cannot be turned into valid JSON."""


def _preview(text: str, limit: int = 160) -> str:
    text = re.sub(r"\s+", " ", text or "").strip()
    return text[:limit] + ("…" if len(text) > limit else "")


def strip_code_fence(text: str) -> str:
    """Return the meatiest fenced block, or the original text."""
    text = (text or "").lstrip("\ufeff").strip()
    fence = re.search(r"```[ \t]*([A-Za-z0-9_+-]*)[ \t]*\n(.*?)```", text, re.DOTALL)
    if fence:
        return fence.group(2).strip()
    return text


def extract_json_object(text: str) -> dict[str, Any]:
    """Strictly extract one JSON object from raw model prose or a code fence.

    A single trailing explanation is tolerated; malformed JSON is not silently
    repaired, because the caller retries with a corrective instruction.
    """
    if not isinstance(text, str) or not text.strip():
        raise OutputParseError("模型返回为空。")

    raw = text.lstrip("\ufeff").strip()
    candidates: list[str] = [raw]

    # Prefer fenced ```json blocks, then any fenced block.
    fenced = re.findall(r"```[ \t]*([A-Za-z0-9_+-]*)[ \t]*\n(.*?)```", raw, re.DOTALL)
    for language, body in fenced:
        if language.lower() in {"json", "javascript", "js", ""}:
            candidates.insert(0, body.strip())

    decoder = json.JSONDecoder()
    for candidate in candidates:
        candidate = candidate.strip()
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except (json.JSONDecodeError, TypeError):
            pass

        # Locate the first plausible balanced object using the stdlib decoder.
        starts = [m.start() for m in re.finditer(r"\{", candidate)][:30]
        for start in starts:
            try:
                parsed, _end = decoder.raw_decode(candidate[start:])
            except json.JSONDecodeError:
                continue
            if isinstance(parsed, dict):
                return parsed

    raise OutputParseError(f"无法从模型输出中解析 JSON：{_preview(raw)}")


def harden_html(value: Any) -> str:
    """Make generated HTML safe-ish before it enters a sandboxed iframe.

    The iframe has an opaque origin (``sandbox="allow-scripts"``), and this CSP
    prevents network exfiltration, external assets, forms and navigation.
    """
    if not isinstance(value, str) or not value.strip():
        raise OutputParseError("模型没有返回 HTML 内容。")
    if len(value) > MAX_HTML_CHARS:
        value = value[:MAX_HTML_CHARS]

    html = value.replace("\x00", "").strip()

    # Drop external scripts, external styles and meta refreshes. Inline code is
    # retained so the prototype remains genuinely interactive.
    html = re.sub(
        r"<script\b[^>]*\bsrc\s*=\s*(['\"]).*?\1[^>]*>\s*</script\s*>",
        "",
        html,
        flags=re.IGNORECASE | re.DOTALL,
    )
    html = re.sub(
        r"<script\b[^>]*\bsrc\s*=\s*[^\s>]+[^>]*>\s*</script\s*>",
        "",
        html,
        flags=re.IGNORECASE | re.DOTALL,
    )
    html = re.sub(r"<link\b[^>]*\bhref\s*=\s*(['\"])(?:https?:)?//.*?\1[^>]*>", "", html, flags=re.IGNORECASE | re.DOTALL)
    html = re.sub(r"<base\b[^>]*>", "", html, flags=re.IGNORECASE)
    # Remove any model-supplied CSP or refresh meta. Untrusted output must never
    # be able to replace our policy or navigate the sandboxed frame on its own.
    html = re.sub(
        r"<meta\b[^>]*http-equiv\s*=\s*['\"]?\s*refresh\b[^>]*>",
        "",
        html,
        flags=re.IGNORECASE,
    )
    html = re.sub(
        r"<meta\b[^>]*http-equiv\s*=\s*['\"]?\s*content-security-policy\b[^>]*>",
        "",
        html,
        flags=re.IGNORECASE,
    )

    csp_meta = f'<meta http-equiv="Content-Security-Policy" content="{_CSP}">'
    if not re.search(r"<html\b", html, flags=re.IGNORECASE):
        html = (
            "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\">"
            f"{csp_meta}<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
            f"</head><body>{html}</body></html>"
        )
    elif re.search(r"<head\b[^>]*>", html, flags=re.IGNORECASE):
        # Always inject first in <head>, even if the model supplied its own meta.
        html = re.sub(
            r"(<head\b[^>]*>)",
            r"\1" + csp_meta,
            html,
            count=1,
            flags=re.IGNORECASE,
        )
    else:
        html = re.sub(
            r"(<html\b[^>]*>)",
            r"\1<head>" + csp_meta + '<meta name="viewport" content="width=device-width,initial-scale=1"></head>',
            html,
            count=1,
            flags=re.IGNORECASE,
        )

    if not re.match(r"\s*<!doctype", html, flags=re.IGNORECASE):
        html = "<!DOCTYPE html>\n" + html
    return html


def clean_latex(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        raise OutputParseError("模型没有返回可识别的 LaTeX。")
    latex = value.strip()
    latex = strip_code_fence(latex)
    latex = re.sub(r"^\s*(?:latex|tex)\s*\n", "", latex, flags=re.IGNORECASE)
    latex = latex.strip()
    pairs = [("$$", "$$"), ("\\[", "\\]"), ("\\(", "\\)"), ("$", "$")]
    for opening, closing in pairs:
        if latex.startswith(opening) and latex.endswith(closing) and len(latex) > len(opening) + len(closing):
            latex = latex[len(opening) : -len(closing)].strip()
            break
    if not latex or re.fullmatch(r"[\s$\\()\[\]]+", latex):
        raise OutputParseError("LaTeX 内容为空。")
    if len(latex) > MAX_LATEX_CHARS:
        raise OutputParseError("LaTeX 内容过长。")
    return latex


_DIAGRAM_PREFIXES = (
    "flowchart",
    "graph",
    "sequencediagram",
    "classdiagram",
    "statediagram",
    "erdiagram",
    "gantt",
    "journey",
    "mindmap",
    "timeline",
    "pie",
    "quadrantchart",
    "requirementdiagram",
    "gitgraph",
    "block-beta",
)


def clean_mermaid(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        raise OutputParseError("模型没有返回 Mermaid 图表。")
    text = strip_code_fence(value).replace("\x00", "").strip()
    text = re.sub(r"%%\{.*?\}%%", "", text, flags=re.DOTALL)
    # Active click handlers can execute JS in some Mermaid configurations.
    text = re.sub(r"(?im)^\s*click\s+.*$", "", text)
    text = re.sub(r"<script\b.*?</script\s*>", "", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"<(iframe|object|embed)\b.*?</\1\s*>", "", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"(?i)javascript\s*:", "", text)
    text = text.strip()
    if not text:
        raise OutputParseError("Mermaid 内容为空。")
    if len(text) > MAX_MERMAID_CHARS:
        raise OutputParseError("Mermaid 图表过长。")
    first_word = text.split(None, 1)[0].lower() if text.split() else ""
    if first_word not in _DIAGRAM_PREFIXES:
        text = "flowchart TD\n    " + text.replace("\n", "\n    ")
    return text


def _as_text(value: Any, fallback: str = "") -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, (int, float)):
        return str(value)
    return fallback


def _as_str_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    out: list[str] = []
    for item in value[:20]:
        if isinstance(item, str) and item.strip():
            out.append(item.strip())
        elif isinstance(item, dict):
            text = _as_text(item.get("text") or item.get("title"))
            if text:
                out.append(text)
    return out


def _math_markdown(title: str, summary: str, latex: str, answer: str, steps: list[dict], assumptions: list[str]) -> str:
    lines = [f"# {title}", "", summary, "", "## 公式", "", "$$", latex, "$$", ""]
    if answer:
        lines.extend(["## 最终结果", "", f"**{answer}**", ""])
    if steps:
        lines.append("## 推导过程")
        lines.append("")
        for step in steps:
            lines.append(f"### {step['title']}")
            if step.get("latex"):
                lines.extend(["", "$$", step["latex"], "$$"])
            if step.get("explanation"):
                lines.extend(["", step["explanation"]])
            lines.append("")
    if assumptions:
        lines.extend(["## 假设", ""])
        lines.extend(f"- {item}" for item in assumptions)
        lines.append("")
    return "\n".join(lines).strip() + "\n"


def normalize_action_output(action: str, data: dict[str, Any]) -> dict[str, Any]:
    """Normalise an action payload and produce a safe, exportable result."""
    if action not in ACTION_META:
        raise ValueError(f"Unknown action: {action}")
    if not isinstance(data, dict):
        raise OutputParseError("模型顶层输出不是 JSON 对象。")

    meta = ACTION_META[action]
    default_titles = {
        "ui": "交互原型",
        "math": "公式推导",
        "diagram": "系统架构图",
        "notes": "会议纪要",
    }
    title = _as_text(data.get("title"))[:120] or default_titles[action]
    summary = _as_text(data.get("summary"))[:500]

    if action == "ui":
        html = harden_html(data.get("html") or data.get("code") or data.get("source"))
        design_notes = _as_str_list(data.get("design_notes") or data.get("notes"))
        payload = {"html": html, "design_notes": design_notes}
        source = html
        if not summary:
            summary = "已根据白板草图生成可直接交互的响应式原型。"

    elif action == "math":
        latex = clean_latex(data.get("latex") or data.get("expression"))
        answer = _as_text(data.get("answer"))[:400]
        raw_steps = data.get("steps") if isinstance(data.get("steps"), list) else []
        steps: list[dict[str, str]] = []
        for index, raw in enumerate(raw_steps[:12]):
            if not isinstance(raw, dict):
                continue
            step_latex = _as_text(raw.get("latex") or raw.get("expression"))
            if step_latex:
                try:
                    step_latex = clean_latex(step_latex)
                except OutputParseError:
                    step_latex = ""
            steps.append(
                {
                    "title": _as_text(raw.get("title"))[:100] or f"步骤 {index + 1}",
                    "latex": step_latex,
                    "explanation": _as_text(raw.get("explanation") or raw.get("detail"))[:800],
                }
            )
        assumptions = _as_str_list(data.get("assumptions"))
        payload = {
            "latex": latex,
            "answer": answer,
            "steps": steps,
            "assumptions": assumptions,
        }
        source = _as_text(data.get("markdown"))[:MAX_MARKDOWN_CHARS] or _math_markdown(
            title, summary, latex, answer, steps, assumptions
        )
        if not summary:
            summary = "已转写手写公式，并给出逐步推导与计算结果。"

    elif action == "diagram":
        mermaid = clean_mermaid(data.get("mermaid") or data.get("diagram") or data.get("code"))
        caption = _as_text(data.get("caption"))[:300]
        diagram_notes = _as_str_list(data.get("notes"))
        payload = {"mermaid": mermaid, "caption": caption, "notes": diagram_notes}
        source = mermaid
        if not summary:
            summary = "已将手绘草图整理为可缩放、可导出的标准流程图。"

    else:  # notes
        markdown = _as_text(data.get("markdown"))
        if not markdown:
            background = _as_text(data.get("background"))
            conclusions = _as_str_list(data.get("conclusions"))
            actions = data.get("actions") if isinstance(data.get("actions"), list) else []
            chunks = [f"# {title}", ""]
            if summary:
                chunks.extend([summary, ""])
            if background:
                chunks.extend(["## 背景", "", background, ""])
            if conclusions:
                chunks.extend(["## 结论", ""] + [f"- {item}" for item in conclusions] + [""])
            if actions:
                chunks.extend(["## 行动项", "", "| 负责人 | 行动项 | 截止时间 |", "| --- | --- | --- |"])
                for item in actions[:20]:
                    if not isinstance(item, dict):
                        continue
                    chunks.append(
                        "| {} | {} | {} |".format(
                            _as_text(item.get("owner"), "待定") or "待定",
                            _as_text(item.get("task"), ""),
                            _as_text(item.get("due"), "待定") or "待定",
                        )
                    )
                chunks.append("")
            markdown = "\n".join(chunks).strip()
        if len(markdown) > MAX_MARKDOWN_CHARS:
            markdown = markdown[:MAX_MARKDOWN_CHARS]
        if not markdown:
            raise OutputParseError("模型没有返回会议纪要内容。")
        action_count = 0
        in_actions = False
        for line in markdown.splitlines():
            lowered = line.strip().lower()
            if lowered.startswith(("## 行动", "## action")):
                in_actions = True
                continue
            if in_actions and lowered.startswith("#"):
                in_actions = False
            if in_actions and line.strip().startswith("|") and not re.match(r"^\|[\s:|-]+\|?$", line.strip()):
                action_count += 1
        table_rows = max(action_count - 1, 0) if action_count else 0
        checkboxes = len(re.findall(r"(?m)^\s*[-*]\s*\[[ xX]\]", markdown))
        payload = {
            "markdown": markdown,
            "action_count": max(table_rows, checkboxes),
        }
        source = markdown
        if not summary:
            summary = "已将零散便签提炼为结构化会议纪要。"

    return {
        "title": title,
        "summary": summary,
        "preview_type": meta["preview_type"],
        "payload": payload,
        "source": source,
        "filename": meta["filename"],
        "mime_type": meta["mime_type"],
    }


def html_escape(value: Any) -> str:
    """Small helper kept here so the backend and tests share one export."""
    return escape(str(value), quote=True)
