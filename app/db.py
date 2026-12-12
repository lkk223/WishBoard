"""SQLite snapshot archive.

SQLite is intentionally dependency-free. Each operation opens a short-lived
connection, which keeps the repository safe under FastAPI's thread pool and
makes the service easy to containerise.
"""

from __future__ import annotations

import json
import sqlite3
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .cleaners import ACTION_META

SCHEMA = """
CREATE TABLE IF NOT EXISTS snapshots (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    action TEXT NOT NULL,
    mode TEXT NOT NULL,
    preset_id TEXT,
    thumbnail TEXT,
    result_json TEXT NOT NULL,
    board_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_created_at ON snapshots(created_at DESC);
"""


def utc_now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def new_snapshot_id() -> str:
    return f"snap_{uuid.uuid4().hex[:14]}"


class SnapshotRepository:
    def __init__(self, database_path: Path | str) -> None:
        self.path = Path(database_path)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.path, timeout=20.0)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA busy_timeout = 5000")
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def init_db(self) -> None:
        with self.connect() as connection:
            connection.executescript(SCHEMA)

    def create(
        self,
        *,
        title: str,
        action: str,
        mode: str,
        preset_id: str | None,
        thumbnail: str | None,
        result: dict[str, Any],
        board: dict[str, Any],
        snapshot_id: str | None = None,
        created_at: str | None = None,
    ) -> str:
        snapshot_id = snapshot_id or new_snapshot_id()
        created_at = created_at or utc_now_iso()
        with self.connect() as connection:
            connection.execute(
                """
                INSERT INTO snapshots
                    (id, title, action, mode, preset_id, thumbnail, result_json, board_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    snapshot_id,
                    title,
                    action,
                    mode,
                    preset_id,
                    thumbnail,
                    json.dumps(result, ensure_ascii=False),
                    json.dumps(board, ensure_ascii=False),
                    created_at,
                ),
            )
        return snapshot_id

    def _summary(self, row: sqlite3.Row) -> dict[str, Any]:
        action = row["action"]
        return {
            "id": row["id"],
            "title": row["title"],
            "action": action,
            "mode": row["mode"],
            "preset_id": row["preset_id"],
            "thumbnail": row["thumbnail"],
            "action_label": ACTION_META.get(action, {}).get("label", action),
            "created_at": row["created_at"],
        }

    def list(self, *, limit: int = 40, offset: int = 0) -> tuple[list[dict[str, Any]], int]:
        with self.connect() as connection:
            total = int(connection.execute("SELECT COUNT(*) FROM snapshots").fetchone()[0])
            rows = connection.execute(
                """
                SELECT id, title, action, mode, preset_id, thumbnail, created_at
                FROM snapshots
                ORDER BY created_at DESC
                LIMIT ? OFFSET ?
                """,
                (limit, offset),
            ).fetchall()
        return [self._summary(row) for row in rows], total

    def get(self, snapshot_id: str) -> dict[str, Any] | None:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT * FROM snapshots WHERE id = ?",
                (snapshot_id,),
            ).fetchone()
        if row is None:
            return None
        summary = self._summary(row)
        try:
            result = json.loads(row["result_json"])
        except json.JSONDecodeError:
            result = {}
        try:
            board = json.loads(row["board_json"])
        except json.JSONDecodeError:
            board = {}
        summary["result"] = result
        summary["board"] = board
        return summary

    def update_title(self, snapshot_id: str, title: str) -> dict[str, Any] | None:
        with self.connect() as connection:
            cursor = connection.execute(
                "UPDATE snapshots SET title = ? WHERE id = ?",
                (title, snapshot_id),
            )
            if cursor.rowcount == 0:
                return None
        return self.get(snapshot_id)

    def delete(self, snapshot_id: str) -> bool:
        with self.connect() as connection:
            cursor = connection.execute("DELETE FROM snapshots WHERE id = ?", (snapshot_id,))
            return cursor.rowcount > 0

    def count(self) -> int:
        with self.connect() as connection:
            return int(connection.execute("SELECT COUNT(*) FROM snapshots").fetchone()[0])
