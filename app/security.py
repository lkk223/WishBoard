"""Small validation helpers around untrusted browser payloads."""

from __future__ import annotations

import base64
import binascii
import re

from .errors import WishBoardError

# Raster formats only. SVG is deliberately excluded from browser-supplied data.
DATA_URL_RE = re.compile(r"^data:image/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\r\n]+)$", re.IGNORECASE)
ANY_IMAGE_DATA_URL_RE = re.compile(r"^data:image/(png|jpeg|jpg|webp|svg\+xml);base64,", re.IGNORECASE)


def validate_image_data_url(value: str | None, max_bytes: int, *, field: str = "图片") -> None:
    if value is None:
        return
    match = DATA_URL_RE.match(value.strip())
    if not match:
        raise WishBoardError(
            f"{field}格式不受支持。",
            code="invalid_image",
            status_code=422,
            hint="仅支持 PNG、JPEG 或 WebP 的 base64 data URL。",
        )
    payload = re.sub(r"\s+", "", match.group(2))
    estimated_bytes = len(payload) * 3 // 4
    if estimated_bytes > max_bytes:
        raise WishBoardError(
            f"{field}过大（约 {estimated_bytes // 1024} KB，上限 {max_bytes // 1024} KB）。",
            code="image_too_large",
            status_code=413,
            hint="请清空部分画布，或降低导出分辨率后重试。",
        )
    try:
        base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise WishBoardError(
            f"{field}数据损坏，无法解码。",
            code="invalid_image",
            status_code=422,
        ) from exc


def decode_base64_image(data_url: str) -> tuple[str, bytes]:
    """Return (mime, bytes) for an already validated raster data URL."""
    header, payload = data_url.split(",", 1)
    mime = header[5:].split(";", 1)[0]
    return mime, base64.b64decode(payload)


def is_any_image_data_url(value: str | None) -> bool:
    return bool(value and ANY_IMAGE_DATA_URL_RE.match(value.strip()))
