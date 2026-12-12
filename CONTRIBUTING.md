# Contributing to WishBoard

Thanks for helping make drawing-to-result workflows better.

## Development setup

```bash
git clone https://github.com/lkk223/WishBoard.git
cd WishBoard
python3.11 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
cp .env.example .env             # optional for DEMO; needed for LIVE
uvicorn app.main:app --reload
```

There is **no frontend build step**. The browser loads native HTML/CSS/ES modules
and locally vendored KaTeX/Mermaid assets.

## Tests

```bash
pytest -q
```

Tests must pass without an API key or network access. If you add a live-model
path, inject a fake client as shown in `tests/test_api.py`; do not make CI call a
paid API.

## Design constraints

- **No chat composer.** The four intent buttons are the only generation triggers.
- **DEMO must stay offline.** No external fonts, CDNs, analytics, or model calls
  in demo mode.
- **Result rendering must stay safe.** Treat every model output as hostile. Keep
  the iframe sandbox, strict JSON parsing, Mermaid hardening and KaTeX trust
  settings intact.
- **The board is a real editor.** New tools should support undo/redo, pointer and
  touch input, and PNG export.
- **Keep the project build-free.** Do not introduce a bundler for the main app.
- **Respect the visual language.** Warm paper, ink, signal lime, editorial type,
  and a dark result console. Avoid adding a generic dashboard layer.

## Screenshots

After a visual change, capture the README screenshots from a real running app:

```bash
python scripts/capture_screenshots.py --base-url http://127.0.0.1:8000 --reset-archive
```

The script also fails on browser console errors, page errors, failed requests, or
unexpected outbound traffic.

## Pull requests

- Keep changes focused and include tests for backend behavior.
- Include before/after screenshots for visible UI changes.
- Run `pytest -q` and a manual DEMO smoke test before opening a PR.
- Never commit `.env`, API keys, browser profiles, databases, or `data/*.db`.

By contributing you agree that your changes are licensed under the project's MIT
License.
