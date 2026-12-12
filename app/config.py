"""Application configuration.

Every runtime knob is environment driven. No API key is ever hard-coded here.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Environment-backed settings for WishBoard."""

    model_config = SettingsConfigDict(
        env_file=ROOT_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "WishBoard"
    app_version: str = "1.0.0"
    app_tagline: str = "万能 AI 交互白板"

    # Demo mode needs no key and makes no outbound request.
    demo_mode: bool = True

    # Any OpenAI-compatible vision endpoint works.
    openai_api_key: str = ""
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-4o-mini"
    openai_timeout_seconds: float = Field(default=90.0, ge=5.0, le=300.0)
    openai_max_retries: int = Field(default=2, ge=0, le=4)
    openai_max_tokens: int = Field(default=4096, ge=512, le=16384)
    openai_temperature: float = Field(default=0.2, ge=0.0, le=1.0)

    # Used only to *estimate* live usage cost in the status bar.
    input_cost_per_mtok: float = Field(default=0.15, ge=0.0)
    output_cost_per_mtok: float = Field(default=0.60, ge=0.0)

    database_path: Path = Path("data/wishboard.db")
    max_image_bytes: int = Field(default=8 * 1024 * 1024, ge=256 * 1024)
    max_thumbnail_bytes: int = Field(default=3 * 1024 * 1024, ge=16 * 1024)
    max_board_bytes: int = Field(default=2 * 1024 * 1024, ge=64 * 1024)

    # The artificial-but-realistic pacing of the offline demo.
    demo_stage_delay_ms: int = Field(default=420, ge=0, le=5000)
    live_stage_delay_ms: int = Field(default=100, ge=0, le=5000)

    @field_validator("openai_base_url")
    @classmethod
    def _normalise_base_url(cls, value: str) -> str:
        value = (value or "").strip().rstrip("/")
        if not value:
            return "https://api.openai.com/v1"
        if not value.startswith(("http://", "https://")):
            raise ValueError("OPENAI_BASE_URL must start with http:// or https://")
        return value

    @field_validator("openai_api_key", mode="before")
    @classmethod
    def _empty_key_to_blank(cls, value: object) -> str:
        if value is None:
            return ""
        return str(value).strip()

    @property
    def live_available(self) -> bool:
        return bool(self.openai_api_key)

    @property
    def database_file(self) -> Path:
        path = Path(self.database_path)
        if not path.is_absolute():
            path = ROOT_DIR / path
        return path

    @property
    def effective_model(self) -> str:
        return self.openai_model or "gpt-4o-mini"

    def public_config(self, *, mode: str) -> dict:
        """Safe-to-expose server configuration. Never includes credentials."""
        return {
            "app_name": self.app_name,
            "version": self.app_version,
            "tagline": self.app_tagline,
            "mode": mode,
            "configured_demo_mode": self.demo_mode,
            "live_available": self.live_available,
            "model": self.effective_model if self.live_available else None,
            "demo_stage_delay_ms": self.demo_stage_delay_ms,
        }


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
