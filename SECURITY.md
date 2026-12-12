# Security

WishBoard handles hand-drawn content and model output, so it treats both as
untrusted input.

## Reporting a vulnerability

Please use GitHub's **Security → Report a vulnerability** flow in the repository
instead of opening a public issue:

<https://github.com/lkk223/WishBoard/security/advisories/new>

Include a minimal reproduction, affected version/commit, and the impact you
believe the issue has. Please do not include real API keys, private canvases, or
production data in the report.

## Built-in boundaries

- Generated HTML is rendered in an iframe with `sandbox="allow-scripts"` and an
  opaque origin.
- Generated HTML is injected with a restrictive CSP
  (`default-src 'none'`, no `connect-src`, no external scripts or styles).
- Model JSON is parsed strictly; malformed output is not silently repaired and
  is retried with a corrective message before a friendly error is shown.
- Mermaid is rendered with `securityLevel: "strict"`, `htmlLabels: false`, and
  `click`/JavaScript directives are removed server-side.
- LaTeX is rendered by KaTeX with `trust: false`.
- API keys stay server-side and are never included in `/api/config`, logs, or
  error messages returned to the browser.
- Uploaded canvas/thumbnail data URLs are limited to raster formats and bounded
  in size.
- SQLite writes are parameterised.

## Deployment notes

WishBoard is designed as a single-user/local-first app. It has no account system,
authentication, or per-user isolation. Do not expose it directly to an untrusted
public network without adding an authenticating reverse proxy, rate limiting, and
separate data directories per user.

The UI can switch between DEMO and LIVE at runtime. If the service is reachable by
other people, they can also invoke LIVE mode with your configured API key. Put the
service behind authentication before exposing it.

## Supported versions

Security fixes are applied to the `main` branch and the latest release on a
best-effort basis.
