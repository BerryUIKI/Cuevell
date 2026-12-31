"""Shared helpers for the unified local creative workspace stores."""

from __future__ import annotations

import base64
import json
from datetime import datetime, timezone
from typing import Any

from app.storage.db import DatabaseManager, db_manager


class WorkspaceError(RuntimeError):
    """Base error carrying a stable HTTP status and safe public message."""

    status_code = 400

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        if status_code is not None:
            self.status_code = status_code


class WorkspaceNotFound(WorkspaceError):
    status_code = 404


class WorkspaceConflict(WorkspaceError):
    status_code = 409


class WorkspaceValidationError(WorkspaceError):
    status_code = 422


class DeletionBlocked(WorkspaceConflict):
    def __init__(self, blockers: list[dict[str, Any]]) -> None:
        self.blockers = blockers
        super().__init__("Media is still referenced; supply force=true to detach and delete explicitly.")


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def encode_cursor(created_at: str, row_id: str) -> str:
    raw = json.dumps({"created_at": created_at, "id": row_id}, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def decode_cursor(cursor: str | None) -> tuple[str, str] | None:
    if not cursor:
        return None
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")))
        created_at = payload["created_at"]
        row_id = payload["id"]
        if not isinstance(created_at, str) or not isinstance(row_id, str) or not created_at or not row_id:
            raise ValueError
        return created_at, row_id
    except Exception:
        raise WorkspaceValidationError("Invalid pagination cursor") from None


def validate_limit(limit: int) -> int:
    if limit < 1 or limit > 100:
        raise WorkspaceValidationError("limit must be between 1 and 100")
    return limit


def loads(value: str | None, default: Any) -> Any:
    if not value:
        return default
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return default


def dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


class WorkspaceStoreBase:
    def __init__(self, manager: DatabaseManager = db_manager, asset_store: Any = None) -> None:
        self.manager = manager
        self._asset_store = asset_store

    @property
    def asset_store(self) -> Any:
        if self._asset_store is None:
            from app.storage.asset_store import asset_store as default_asset_store

            self._asset_store = default_asset_store
        return self._asset_store

    async def _project_exists(self, conn: Any, project_id: str | None) -> bool:
        if project_id is None:
            return True
        async with conn.execute("SELECT 1 FROM projects WHERE id = ?", (project_id,)) as cursor:
            return await cursor.fetchone() is not None
