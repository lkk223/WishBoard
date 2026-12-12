# Third-Party Notices

WishBoard is MIT-licensed. It also redistributes the following open-source assets
so that DEMO mode can run without a CDN or any outbound request.

## Mermaid

- Files: `app/static/vendor/mermaid.min.js`
- Version: 11.12.0
- License: MIT
- Upstream: <https://github.com/mermaid-js/mermaid>
- License copy: [licenses/mermaid-MIT.txt](licenses/mermaid-MIT.txt)

## KaTeX

- Files: `app/static/vendor/katex.min.js`, `app/static/vendor/katex.min.css`,
  `app/static/vendor/fonts/KaTeX_*.woff2`
- Version: 0.16.22
- License: MIT for the software. The KaTeX font files are distributed upstream
  under the SIL Open Font License 1.1.
- Upstream: <https://github.com/KaTeX/KaTeX>
- Software license copy: [licenses/katex-MIT.txt](licenses/katex-MIT.txt)
- Font license: <https://github.com/KaTeX/KaTeX/tree/main/fonts>

## Manrope

- Files: `app/static/fonts/manrope-latin.woff2`
- License: SIL Open Font License 1.1
- Upstream: <https://github.com/googlefonts/manrope>
- License copy: [licenses/manrope-OFL.txt](licenses/manrope-OFL.txt)

## Caveat

- Files: `app/static/fonts/caveat-400.woff2`, `app/static/fonts/caveat-600.woff2`
- License: SIL Open Font License 1.1
- Upstream: <https://github.com/googlefonts/caveat>
- License copy: [licenses/caveat-OFL.txt](licenses/caveat-OFL.txt)

## Development-only tools

Pytest, Playwright, Pillow and their dependencies are used for development,
testing and README screenshot generation. They are not served to the browser and
do not form part of the deployed application.

## Python runtime dependencies

FastAPI, Uvicorn, Pydantic, pydantic-settings and HTTPX retain their respective
upstream licenses and are installed from PyPI rather than vendored into this
repository. See each project's published package metadata.
