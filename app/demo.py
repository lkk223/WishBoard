"""Offline demo catalogue.

The four cases ship with real stroke data in the browser and deterministic
outputs here. Demo generation never performs an outbound request.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

DEMO_DIR = Path(__file__).resolve().parent / "demo_content"

PRESETS: list[dict[str, Any]] = [
    {
        "id": "sketch-to-ui",
        "index": 1,
        "title": "草图变网页",
        "subtitle": "SaaS 定价页",
        "action": "ui",
        "action_label": "生成交互原型",
        "description": "几根歪歪扭扭的线框，变成能点击、能切换计费周期的定价页。",
        "tag": "Sketch → UI",
        "accent": "#5b61f6",
        "icon": "layout",
    },
    {
        "id": "math-compound",
        "index": 2,
        "title": "手写公式演算",
        "subtitle": "复利终值",
        "action": "math",
        "action_label": "识别公式并演算",
        "description": "手写复利公式和一组参数，得到标准 LaTeX、84 期推导与精确结果。",
        "tag": "Ink → LaTeX",
        "accent": "#178a6b",
        "icon": "formula",
    },
    {
        "id": "rough-to-architecture",
        "index": 3,
        "title": "乱线变架构图",
        "subtitle": "订单系统",
        "action": "diagram",
        "action_label": "整理为标准图表",
        "description": "几个方框和箭头，自动补齐成可缩放、可导出的 Mermaid 架构图。",
        "tag": "Rough → Mermaid",
        "accent": "#b46a15",
        "icon": "diagram",
    },
    {
        "id": "sticky-to-minutes",
        "index": 4,
        "title": "脑暴变纪要",
        "subtitle": "引导优化复盘",
        "action": "notes",
        "action_label": "沉淀为会议纪要",
        "description": "五张散落的会议便签，沉淀成带结论、负责人和截止日期的行动文档。",
        "tag": "Stickies → Actions",
        "accent": "#bd4d72",
        "icon": "notes",
    },
]

PRESET_BY_ID = {preset["id"]: preset for preset in PRESETS}
PRESET_BY_ACTION = {preset["action"]: preset for preset in PRESETS}

DEMO_USAGE: dict[str, dict[str, int]] = {
    "ui": {"input_tokens": 1840, "output_tokens": 2140},
    "math": {"input_tokens": 1240, "output_tokens": 1320},
    "diagram": {"input_tokens": 1430, "output_tokens": 1080},
    "notes": {"input_tokens": 1610, "output_tokens": 1890},
}


def _read_text(filename: str) -> str:
    return (DEMO_DIR / filename).read_text(encoding="utf-8").strip()


def _read_json(filename: str) -> dict[str, Any]:
    return json.loads((DEMO_DIR / filename).read_text(encoding="utf-8"))


def load_demo_case(action: str) -> dict[str, Any]:
    """Load the deterministic showcase output for one action."""
    if action == "ui":
        html = _read_text("ui_pricing.html")
        return {
            "title": "Luma · SaaS 定价页",
            "summary": "把三张手绘定价卡转成可交互的响应式网页：月付/年付实时切换，方案按钮带无障碍状态反馈。",
            "html": html,
            "design_notes": [
                "三栏定价在窄屏自动压缩，预览面板内仍保持完整首屏信息。",
                "月付 / 年付切换即时更新价格，并用 aria-live 播报结果。",
                "纯原生 HTML/CSS/JS、零外部请求，生成结果可独立部署。",
            ],
        }

    if action == "math":
        return _read_json("math_compound.json")

    if action == "diagram":
        return _read_json("diagram.json")

    if action == "notes":
        return {
            "title": "新用户引导精简 · 会议纪要",
            "summary": "从五张零散便签中提炼出流失归因、三项决策与四位负责人的行动清单，并补齐风险与灰度门槛。",
            "markdown": _read_text("notes_meeting.md"),
        }

    raise ValueError(f"Unknown demo action: {action}")
