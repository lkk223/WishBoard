#!/usr/bin/env python3
"""Capture the README screenshots from a running WishBoard instance.

The script drives a real Chrome through the same browser flows a person uses.
It never fakes DOM states or result content.

Usage:
    python scripts/capture_screenshots.py --base-url http://127.0.0.1:8000 --reset-archive
    python scripts/capture_screenshots.py --chrome-path "C:/Program Files/Google/Chrome/Application/chrome.exe"

Requirements:
    pip install -r requirements-dev.txt
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import httpx
from PIL import Image
from playwright.sync_api import Page, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "docs" / "screenshots"

CASES = [
    {
        "preset": "sketch-to-ui",
        "action": "ui",
        "file": "02-sketch-to-ui.png",
        "ready": "#previewView iframe",
    },
    {
        "preset": "math-compound",
        "action": "math",
        "file": "03-math-derivation.png",
        "ready": ".math-expression .katex",
    },
    {
        "preset": "rough-to-architecture",
        "action": "diagram",
        "file": "04-architecture-diagram.png",
        "ready": ".diagram-stage svg",
    },
    {
        "preset": "sticky-to-minutes",
        "action": "notes",
        "file": "05-action-minutes.png",
        "ready": ".markdown-doc h1",
    },
]

CHROME_CANDIDATES = [
    Path(os.environ.get("CHROME_PATH", "")) if os.environ.get("CHROME_PATH") else None,
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    Path(os.environ.get("LOCALAPPDATA", "")) / "Google/Chrome/Application/chrome.exe",
    Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
    Path("/usr/bin/google-chrome"),
    Path("/usr/bin/chromium"),
    Path("/usr/bin/chromium-browser"),
]


def find_chrome() -> Path | None:
    for candidate in CHROME_CANDIDATES:
        if candidate and str(candidate) and candidate.is_file():
            return candidate
    return None


def reset_archive(base_url: str) -> int:
    """Delete existing snapshots so the visual archive is deterministic."""
    deleted = 0
    with httpx.Client(base_url=base_url, timeout=20.0) as client:
        while True:
            response = client.get("/api/snapshots", params={"limit": 100})
            response.raise_for_status()
            items = response.json()["items"]
            if not items:
                break
            for item in items:
                client.delete(f"/api/snapshots/{item['id']}").raise_for_status()
                deleted += 1
    return deleted


def optimize_png(path: Path, max_width: int = 2000) -> None:
    with Image.open(path) as image:
        if image.width <= max_width:
            return
        ratio = max_width / image.width
        resized = image.resize((max_width, round(image.height * ratio)), Image.Resampling.LANCZOS)
        if resized.mode not in {"RGB", "RGBA"}:
            resized = resized.convert("RGB")
        resized.save(path, format="PNG", optimize=True)


def dismiss_sample(page: Page) -> None:
    dismiss = page.locator("#dismissSampleNote")
    if dismiss.is_visible():
        dismiss.click()
        page.wait_for_timeout(180)


def settle(page: Page, milliseconds: int = 700) -> None:
    page.wait_for_timeout(milliseconds)
    page.mouse.move(800, 8)


def capture(page: Page, path: Path) -> None:
    page.screenshot(path=str(path), full_page=False)
    optimize_png(path)
    print(f"  captured {path.name} ({path.stat().st_size // 1024} KB)")


def wait_for_result(page: Page, action: str) -> None:
    page.wait_for_selector("#resultToolbar:not([hidden])", timeout=30_000)
    page.wait_for_function("() => document.querySelectorAll('.stage-item.is-done').length === 4")
    page.wait_for_selector(f'.wish-button[data-action="{action}"]:not(.is-running)', timeout=30_000)
    ready = next(case["ready"] for case in CASES if case["action"] == action)
    page.wait_for_selector(ready, state="visible", timeout=30_000)
    page.wait_for_timeout(900)


def load_case(page: Page, preset: str, action: str) -> None:
    page.locator(f'[data-preset="{preset}"]').click()
    page.wait_for_timeout(550)
    dismiss_sample(page)
    page.locator(f'.wish-button[data-action="{action}"]').click()
    wait_for_result(page, action)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--base-url",
        default=os.environ.get("WISHBOARD_URL", "http://127.0.0.1:8000"),
        help="Running WishBoard URL (default: WISHBOARD_URL or http://127.0.0.1:8000)",
    )
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--chrome-path", default=None)
    parser.add_argument(
        "--reset-archive",
        action="store_true",
        help="Delete existing snapshots first, so the archive screenshot contains just this run.",
    )
    parser.add_argument("--width", type=int, default=1600)
    parser.add_argument("--height", type=int, default=1000)
    parser.add_argument("--dpr", type=float, default=1.5)
    args = parser.parse_args()

    base_url = args.base_url.rstrip("/")
    out_dir = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    try:
        health = httpx.get(f"{base_url}/api/health", timeout=10.0)
        health.raise_for_status()
    except httpx.HTTPError as exc:
        print(f"WishBoard is not reachable at {base_url}: {exc}", file=sys.stderr)
        return 2

    if args.reset_archive:
        deleted = reset_archive(base_url)
        print(f"Archive reset: removed {deleted} existing snapshot(s).")

    chrome = Path(args.chrome_path) if args.chrome_path else find_chrome()
    if args.chrome_path and not chrome.is_file():
        print(f"Chrome executable not found: {args.chrome_path}", file=sys.stderr)
        return 2

    console_errors: list[str] = []
    page_errors: list[str] = []
    failed_requests: list[str] = []
    outbound: set[str] = set()

    def track_request(request):
        url = request.url
        if url.startswith(("http://127.0.0.1", "http://localhost", "data:", "blob:")):
            return
        if url.startswith(("http://", "https://")):
            outbound.add(url)

    with sync_playwright() as playwright:
        launch_options = {"headless": True, "args": ["--disable-gpu", "--hide-scrollbars"]}
        if chrome:
            launch_options["executable_path"] = str(chrome)
        browser = playwright.chromium.launch(**launch_options)
        context = browser.new_context(
            viewport={"width": args.width, "height": args.height},
            device_scale_factor=args.dpr,
            locale="zh-CN",
            timezone_id="Asia/Shanghai",
            color_scheme="light",
            reduced_motion="no-preference",
        )
        page = context.new_page()
        page.on(
            "console",
            lambda message: console_errors.append(message.text)
            if message.type == "error"
            else None,
        )
        page.on("pageerror", lambda error: page_errors.append(str(error)))
        page.on("requestfailed", lambda request: failed_requests.append(request.url))
        page.on("request", track_request)

        page.goto(base_url, wait_until="networkidle")
        page.wait_for_function("window.__WISHBOARD_READY__ === true", timeout=20_000)
        settle(page, 1000)

        if page.locator("#snapshotCount").inner_text().strip() != "0":
            raise RuntimeError("Archive is not empty. Re-run with --reset-archive.")
        print("Capturing initial canvas…")
        capture(page, out_dir / "01-initial-canvas.png")

        for index, case in enumerate(CASES, start=1):
            print(f"Capturing {case['file']}…")
            load_case(page, case["preset"], case["action"])
            if case["action"] == "notes":
                # Show the part of the generated document that proves the
                # sticky-notes-to-action-items transformation, starting at a
                # section heading so the crop is intentional.
                page.locator(".minutes-result").evaluate(
                    """(el) => {
                        const heading = [...el.querySelectorAll('h2')]
                            .find((item) => item.textContent.includes('关键结论'));
                        el.scrollTop = heading ? Math.max(0, heading.offsetTop - 18) : 0;
                    }"""
                )
                page.wait_for_timeout(350)
            settle(page)
            capture(page, out_dir / case["file"])

        print("Capturing snapshot archive…")
        page.locator("#archiveButton").click()
        page.wait_for_selector(".snapshot-card", timeout=10_000)
        page.wait_for_function(
            "() => document.querySelectorAll('.snapshot-card').length === 4",
            timeout=10_000,
        )
        page.wait_for_timeout(700)
        page.mouse.move(800, 8)
        capture(page, out_dir / "06-snapshot-archive.png")

        total = page.locator(".snapshot-card").count()
        count_badge = page.locator("#snapshotCount").inner_text()
        browser.close()

    problems = []
    if total != 4:
        problems.append(f"expected 4 snapshots, found {total}")
    if count_badge != "4":
        problems.append(f"expected snapshot badge 4, found {count_badge!r}")
    if console_errors:
        problems.append(f"console errors: {console_errors}")
    if page_errors:
        problems.append(f"page errors: {page_errors}")
    if failed_requests:
        problems.append(f"failed requests: {failed_requests}")
    if outbound:
        problems.append(f"unexpected outbound requests: {sorted(outbound)}")

    if problems:
        print("\nScreenshot run failed:", file=sys.stderr)
        for problem in problems:
            print(f"- {problem}", file=sys.stderr)
        return 1

    print("\nAll screenshots captured with no console, page, network or outbound errors.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
