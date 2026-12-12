"""Friendly, structured application errors."""

from __future__ import annotations


class WishBoardError(Exception):
    def __init__(
        self,
        message: str,
        *,
        code: str = "bad_request",
        status_code: int = 400,
        hint: str | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code
        self.hint = hint

    def to_dict(self) -> dict:
        payload: dict[str, str] = {"code": self.code, "message": self.message}
        if self.hint:
            payload["hint"] = self.hint
        return payload


class LLMServiceError(WishBoardError):
    def __init__(self, message: str, *, code: str = "llm_error", hint: str | None = None):
        super().__init__(message, code=code, status_code=502, hint=hint)
