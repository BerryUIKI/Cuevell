"""Durable local media and generation records on the migrated workspace schema."""

from __future__ import annotations

import asyncio
import hashlib
import uuid
from pathlib import Path
from typing import Any
from weakref import WeakKeyDictionary

from app.core.media_validator import inspect_media_metadata, sanitize_filename, validate_and_inspect_media
from app.core.workers import run_blocking
from app.schemas.workspace import (
    CostRecord,
    CostRecordInput,
    Generation,
    GenerationCreate,
    GenerationOutput,
    GenerationOutputCreate,
    GenerationPage,
    GenerationSummary,
    GenerationUpdate,
    MediaFile,
    MediaPage,
    TERMINAL_GENERATION_STATUSES,
    normalize_media_type,
    now_iso,
    sanitize_parameters,
)
from app.storage.workspace_common import (
    WorkspaceConflict,
    WorkspaceError,
    WorkspaceNotFound,
    WorkspaceStoreBase,
    WorkspaceValidationError,
    decode_cursor,
    dumps,
    encode_cursor,
    loads,
    validate_limit,
)

_GENERATION_LOCK: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Lock] = WeakKeyDictionary()


def _generation_lock() -> asyncio.Lock:
    loop = asyncio.get_running_loop()
    lock = _GENERATION_LOCK.get(loop)
    if lock is None:
        lock = asyncio.Lock()
        _GENERATION_LOCK[loop] = lock
    return lock


def _media_from_row(row: Any, *, available: bool, base: str = "/api/v1/workspace/media") -> MediaFile:
    media_id = row["id"]
    return MediaFile(
        id=media_id,
        legacy_asset_id=row["legacy_asset_id"],
        content_hash=row["content_hash"],
        filename=row["filename"],
        file_path=row["file_path"],
        media_type=normalize_media_type(row["media_type"]),
        mime_type=row["mime_type"],
        extension=row["extension"],
        is_animated=bool(row["is_animated"]),
        codec=row["codec"],
        byte_size=row["byte_size"] or 0,
        width=row["width"],
        height=row["height"],
        source=row["source"],
        origin=loads(row["origin_json"], {}),
        project_id=row["project_id"],
        generation_id=row["generation_id"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        deleted_at=row["deleted_at"],
        available=available,
        preview_url=f"{base}/{media_id}/preview" if available else None,
        download_url=f"{base}/{media_id}/download" if available else None,
    )


def _generation_from_row(
    row: Any,
    *,
    source_media_ids: list[str],
    outputs: list[GenerationOutput],
    costs: list[CostRecord],
) -> Generation:
    return Generation(
        id=row["id"],
        project_id=row["project_id"],
        legacy_task_id=row["legacy_task_id"],
        action=row["action"],
        provider=row["provider"],
        model=row["model"],
        prompt=row["prompt"] or "",
        negative_prompt=row["negative_prompt"],
        parameters=loads(row["parameters_json"], {}),
        status=row["status"],
        parent_generation_id=row["parent_generation_id"],
        started_at=row["started_at"],
        finished_at=row["finished_at"],
        duration_ms=row["duration_ms"],
        error_summary=row["error_summary"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        deleted_at=row["deleted_at"],
        source_media_ids=source_media_ids,
        outputs=outputs,
        cost_records=costs,
    )


class WorkspaceMediaGenerationStore(WorkspaceStoreBase):
    """Media registration, generation batches and restart reconciliation."""

    async def _media_available(self, row: Any) -> bool:
        path = self.asset_store.assets_dir / row["file_path"]
        return await run_blocking(Path.is_file, path)

    async def _media_from_rows(self, rows: list[Any]) -> list[MediaFile]:
        result: list[MediaFile] = []
        for row in rows:
            available = await self._media_available(row) if row["deleted_at"] is None else False
            result.append(_media_from_row(row, available=available))
        return result

    async def get_media_row(self, media_id: str, *, include_deleted: bool = False) -> Any:
        conn = await self.manager.get_connection()
        query = "SELECT * FROM media_files WHERE id = ?"
        if not include_deleted:
            query += " AND deleted_at IS NULL"
        async with conn.execute(query, (media_id,)) as cursor:
            row = await cursor.fetchone()
        if row is None:
            raise WorkspaceNotFound("Media not found")
        return row

    async def get_media(self, media_id: str, *, include_deleted: bool = False) -> MediaFile:
        row = await self.get_media_row(media_id, include_deleted=include_deleted)
        available = await self._media_available(row) if row["deleted_at"] is None else False
        return _media_from_row(row, available=available)

    async def get_media_absolute_path(self, media_id: str) -> tuple[MediaFile, Path]:
        row = await self.get_media_row(media_id)
        available = await self._media_available(row)
        if not available:
            raise WorkspaceNotFound("Media file is missing on disk")
        return _media_from_row(row, available=True), self.asset_store.assets_dir / row["file_path"]

    async def list_media(
        self,
        *,
        media_type: str | None = None,
        project_id: str | None = None,
        generation_id: str | None = None,
        source: str | None = None,
        available: bool | None = None,
        search: str | None = None,
        cursor: str | None = None,
        limit: int = 24,
    ) -> MediaPage:
        limit = validate_limit(limit)
        after = decode_cursor(cursor)
        conn = await self.manager.get_connection()
        clauses = ["deleted_at IS NULL"]
        params: list[Any] = []
        for column, value in (
            ("media_type", media_type), ("project_id", project_id),
            ("generation_id", generation_id), ("source", source),
        ):
            if value is not None:
                clauses.append(f"{column} = ?")
                params.append(value)
        if search:
            clauses.append("filename LIKE ? ESCAPE '\\'")
            escaped = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            params.append(f"%{escaped}%")
        if after is not None:
            clauses.append("(created_at < ? OR (created_at = ? AND id < ?))")
            params.extend([after[0], after[0], after[1]])
        query = f"SELECT * FROM media_files WHERE {' AND '.join(clauses)} ORDER BY created_at DESC, id DESC"
        if available is None:
            params.append(limit + 1)
            async with conn.execute(query + " LIMIT ?", params) as rows_cursor:
                rows = list(await rows_cursor.fetchall())
            page_rows = rows[:limit]
            next_cursor = encode_cursor(page_rows[-1]["created_at"], page_rows[-1]["id"]) if len(rows) > limit else None
        else:
            # Availability is derived from disk; scan deterministically until the
            # requested page is filled so the cursor never skips unmatching rows.
            page_rows = []
            next_cursor = None
            async with conn.execute(query, params) as rows_cursor:
                async for row in rows_cursor:
                    if (await self._media_available(row)) is not available:
                        continue
                    if len(page_rows) == limit:
                        last = page_rows[-1]
                        next_cursor = encode_cursor(last["created_at"], last["id"])
                        break
                    page_rows.append(row)
        items = await self._media_from_rows(page_rows)
        return MediaPage(items=items, next_cursor=next_cursor)

    async def register_media_bytes(
        self,
        data: bytes,
        filename: str,
        *,
        media_type: str | None = None,
        source: str = "imported",
        origin: dict[str, Any] | None = None,
        project_id: str | None = None,
        generation_id: str | None = None,
    ) -> MediaFile:
        """Validate, store atomically and register one local media record."""
        if project_id is not None:
            conn = await self.manager.get_connection()
            if not await self._project_exists(conn, project_id):
                raise WorkspaceValidationError("Project not found")
        if generation_id is not None:
            await self.get_generation_row(generation_id)
        name = sanitize_filename(filename)
        try:
            mime, width, height = await run_blocking(validate_and_inspect_media, data, name)
        except Exception as error:
            status = getattr(error, "status_code", 400)
            detail = getattr(error, "detail", None) or str(error)
            raise WorkspaceError(str(detail), status_code=int(status)) from None
        metadata = await run_blocking(inspect_media_metadata, data)
        inferred_type = "video" if mime.startswith("video/") else "image"
        resolved_type = normalize_media_type(media_type) if media_type else inferred_type
        extension = str(metadata["extension"])
        stem = Path(name).stem
        final_filename = f"{stem}{extension}"
        content_hash = hashlib.sha256(data).hexdigest()
        # Reuse the existing content-addressed container and atomic publication
        # without creating a duplicate legacy `assets` row for workspace media.
        file_path = await run_blocking(self.asset_store._persist_bytes, data, content_hash, extension)
        now = now_iso()
        media_id = f"media_{uuid.uuid4()}"
        conn = await self.manager.get_connection()
        await conn.execute(
            """INSERT INTO media_files (
                   id, content_hash, filename, file_path, media_type, mime_type, extension,
                   is_animated, codec, byte_size, width, height, source, origin_json,
                   project_id, generation_id, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                media_id, content_hash, final_filename, file_path, resolved_type,
                metadata.get("mime_type"), extension,
                1 if metadata.get("is_animated") else 0, metadata.get("codec"), len(data),
                width or None, height or None, source, dumps(sanitize_parameters(origin or {})),
                project_id, generation_id, now, now,
            ),
        )
        await conn.commit()
        return await self.get_media(media_id)

    async def capture_legacy_asset(
        self,
        *,
        legacy_id: str,
        content_hash: str,
        filename: str,
        file_path: str,
        media_type: str,
        mime_type: str | None,
        extension: str | None,
        is_animated: bool,
        codec: str | None,
        byte_size: int,
        width: int | None,
        height: int | None,
        project_id: str | None,
        created_at: str,
    ) -> None:
        """Best-effort mapping for records created through the legacy asset API."""
        conn = await self.manager.get_connection()
        now = now_iso()
        try:
            async with conn.execute(
                "SELECT 1 FROM media_files WHERE legacy_asset_id = ?", (legacy_id,)
            ) as cursor:
                if await cursor.fetchone() is not None:
                    return
            await conn.execute(
                """INSERT INTO media_files (
                       id, legacy_asset_id, content_hash, filename, file_path, media_type,
                       mime_type, extension, is_animated, codec, byte_size, width, height,
                       source, origin_json, project_id, created_at, updated_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'legacy_import', ?, ?, ?, ?)""",
                (
                    f"media_{legacy_id}", legacy_id, content_hash, filename, file_path,
                    normalize_media_type(media_type), mime_type, extension, 1 if is_animated else 0,
                    codec, byte_size or 0, width, height, dumps({"legacy_asset": True}),
                    project_id, created_at or now, now,
                ),
            )
            await conn.commit()
        except Exception:
            # The legacy record remains authoritative if mapping fails; the
            # startup migration/backfill repairs missing mappings.
            pass

    async def import_media_upload(
        self,
        data: bytes,
        filename: str | None,
        *,
        project_id: str | None = None,
        generation_id: str | None = None,
        source: str = "imported",
    ) -> MediaFile:
        return await self.register_media_bytes(
            data, filename or "upload.png", project_id=project_id,
            generation_id=generation_id, source=source,
        )

    async def get_generation_row(self, generation_id: str, *, include_deleted: bool = False) -> Any:
        conn = await self.manager.get_connection()
        query = "SELECT * FROM generations WHERE id = ?"
        if not include_deleted:
            query += " AND deleted_at IS NULL"
        async with conn.execute(query, (generation_id,)) as cursor:
            row = await cursor.fetchone()
        if row is None:
            raise WorkspaceNotFound("Generation not found")
        return row

    async def _generation_parts(self, row: Any) -> tuple[list[str], list[GenerationOutput], list[CostRecord]]:
        conn = await self.manager.get_connection()
        async with conn.execute(
            "SELECT media_id FROM generation_sources WHERE generation_id = ? ORDER BY position, media_id",
            (row["id"],),
        ) as cursor:
            source_ids = [item["media_id"] for item in await cursor.fetchall()]
        async with conn.execute(
            "SELECT * FROM generation_outputs WHERE generation_id = ? ORDER BY batch_index",
            (row["id"],),
        ) as cursor:
            output_rows = await cursor.fetchall()
        outputs: list[GenerationOutput] = []
        for output_row in output_rows:
            media = None
            if output_row["media_id"] is not None:
                async with conn.execute(
                    "SELECT * FROM media_files WHERE id = ? AND deleted_at IS NULL",
                    (output_row["media_id"],),
                ) as media_cursor:
                    media_row = await media_cursor.fetchone()
                if media_row is not None:
                    available = await self._media_available(media_row)
                    media = _media_from_row(media_row, available=available)
                    availability = "available" if available else "unavailable"
                else:
                    availability = "unavailable"
            else:
                availability = output_row["availability"]
            outputs.append(GenerationOutput(
                id=output_row["id"], generation_id=output_row["generation_id"],
                media_id=output_row["media_id"], batch_index=output_row["batch_index"],
                label=output_row["label"], availability=availability,
                created_at=output_row["created_at"], media=media,
            ))
        async with conn.execute(
            "SELECT * FROM generation_costs WHERE generation_id = ? ORDER BY created_at, id",
            (row["id"],),
        ) as cursor:
            costs = [CostRecord(
                id=cost["id"], generation_id=cost["generation_id"], provider=cost["provider"],
                model=cost["model"], amount=cost["amount"], currency=cost["currency"],
                unit=cost["unit"], note=cost["note"], created_at=cost["created_at"],
            ) for cost in await cursor.fetchall()]
        return source_ids, outputs, costs

    async def get_generation(self, generation_id: str, *, include_deleted: bool = False) -> Generation:
        row = await self.get_generation_row(generation_id, include_deleted=include_deleted)
        source_ids, outputs, costs = await self._generation_parts(row)
        return _generation_from_row(row, source_media_ids=source_ids, outputs=outputs, costs=costs)

    async def create_generation(self, payload: GenerationCreate) -> Generation:
        conn = await self.manager.get_connection()
        if not await self._project_exists(conn, payload.project_id):
            raise WorkspaceValidationError("Project not found")
        for media_id in payload.source_media_ids:
            try:
                await self.get_media_row(media_id)
            except WorkspaceNotFound:
                raise WorkspaceValidationError(f"Source media not found: {media_id}") from None
        if payload.parent_generation_id is not None:
            try:
                await self.get_generation_row(payload.parent_generation_id)
            except WorkspaceNotFound:
                raise WorkspaceValidationError("Parent generation not found") from None
        generation_id = f"gen_{uuid.uuid4()}"
        now = now_iso()
        async with _generation_lock():
            await conn.execute(
                """INSERT INTO generations (
                       id, project_id, action, provider, model, prompt, negative_prompt,
                       parameters_json, status, parent_generation_id, created_at, updated_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    generation_id, payload.project_id, payload.action, payload.provider, payload.model,
                    payload.prompt, payload.negative_prompt,
                    dumps(sanitize_parameters(payload.parameters)), payload.status,
                    payload.parent_generation_id, now, now,
                ),
            )
            for position, media_id in enumerate(dict.fromkeys(payload.source_media_ids)):
                await conn.execute(
                    "INSERT INTO generation_sources (generation_id, media_id, position) VALUES (?, ?, ?)",
                    (generation_id, media_id, position),
                )
            await conn.commit()
        return await self.get_generation(generation_id)

    async def list_generations(
        self,
        *,
        project_id: str | None = None,
        status: str | None = None,
        model: str | None = None,
        provider: str | None = None,
        parent_id: str | None = None,
        include_deleted: bool = False,
        cursor: str | None = None,
        limit: int = 24,
    ) -> GenerationPage:
        limit = validate_limit(limit)
        after = decode_cursor(cursor)
        conn = await self.manager.get_connection()
        clauses: list[str] = []
        params: list[Any] = []
        if not include_deleted:
            clauses.append("deleted_at IS NULL")
        for column, value in (
            ("project_id", project_id), ("status", status), ("model", model),
            ("provider", provider), ("parent_generation_id", parent_id),
        ):
            if value is not None:
                clauses.append(f"{column} = ?")
                params.append(value)
        if after is not None:
            clauses.append("(created_at < ? OR (created_at = ? AND id < ?))")
            params.extend([after[0], after[0], after[1]])
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        query = f"""SELECT g.*, (SELECT COUNT(*) FROM generation_outputs o WHERE o.generation_id = g.id) AS output_count
                    FROM generations g {where} ORDER BY g.created_at DESC, g.id DESC LIMIT ?"""
        params.append(limit + 1)
        async with conn.execute(query, params) as cursor_rows:
            rows = await cursor_rows.fetchall()
        page_rows = rows[:limit]
        items = [GenerationSummary(
            id=row["id"], project_id=row["project_id"], action=row["action"], provider=row["provider"],
            model=row["model"], prompt_excerpt=(row["prompt"] or "")[:160], status=row["status"],
            parent_generation_id=row["parent_generation_id"], output_count=row["output_count"] or 0,
            created_at=row["created_at"], updated_at=row["updated_at"], deleted_at=row["deleted_at"],
        ) for row in page_rows]
        next_cursor = encode_cursor(page_rows[-1]["created_at"], page_rows[-1]["id"]) if len(rows) > limit else None
        return GenerationPage(items=items, next_cursor=next_cursor)

    async def update_generation(self, generation_id: str, payload: GenerationUpdate) -> Generation:
        async with _generation_lock():
            row = await self.get_generation_row(generation_id)
            if payload.status is not None:
                previous = row["status"]
                if previous in TERMINAL_GENERATION_STATUSES and payload.status != previous:
                    raise WorkspaceConflict("Generation is already terminal and cannot change status")
            fields: dict[str, Any] = {}
            for field in ("status", "started_at", "finished_at", "duration_ms", "error_summary"):
                value = getattr(payload, field)
                if value is not None:
                    fields[field] = value
            if fields:
                fields["updated_at"] = now_iso()
                assignments = ", ".join(f"{key} = ?" for key in fields)
                conn = await self.manager.get_connection()
                await conn.execute(
                    f"UPDATE generations SET {assignments} WHERE id = ?",
                    [*fields.values(), generation_id],
                )
                await conn.commit()
            if payload.cost_records:
                await self._replace_cost_records(generation_id, payload.cost_records)
        return await self.get_generation(generation_id)

    async def _replace_cost_records(self, generation_id: str, records: list[CostRecordInput]) -> None:
        conn = await self.manager.get_connection()
        now = now_iso()
        await conn.execute("DELETE FROM generation_costs WHERE generation_id = ?", (generation_id,))
        for record in records:
            await conn.execute(
                """INSERT INTO generation_costs (id, generation_id, provider, model, amount, currency, unit, note, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (f"cost_{uuid.uuid4()}", generation_id, record.provider, record.model,
                 record.amount, record.currency, record.unit, record.note, now),
            )
        await conn.commit()

    async def add_generation_output(self, generation_id: str, payload: GenerationOutputCreate) -> GenerationOutput:
        async with _generation_lock():
            row = await self.get_generation_row(generation_id)
            try:
                media_row = await self.get_media_row(payload.media_id)
            except WorkspaceNotFound:
                raise WorkspaceValidationError("Output media not found") from None
            conn = await self.manager.get_connection()
            batch_index = payload.batch_index
            if batch_index is None:
                async with conn.execute(
                    "SELECT COALESCE(MAX(batch_index), -1) + 1 AS next_index FROM generation_outputs WHERE generation_id = ?",
                    (generation_id,),
                ) as cursor:
                    batch_index = int((await cursor.fetchone())["next_index"])
            else:
                async with conn.execute(
                    "SELECT 1 FROM generation_outputs WHERE generation_id = ? AND batch_index = ?",
                    (generation_id, batch_index),
                ) as cursor:
                    if await cursor.fetchone() is not None:
                        raise WorkspaceValidationError("batch_index already exists in this generation")
            now = now_iso()
            output_id = f"out_{uuid.uuid4()}"
            await conn.execute(
                """INSERT INTO generation_outputs (id, generation_id, media_id, batch_index, label, availability, created_at)
                   VALUES (?, ?, ?, ?, ?, 'available', ?)""",
                (output_id, generation_id, payload.media_id, batch_index, payload.label, now),
            )
            await conn.execute(
                "UPDATE media_files SET generation_id = COALESCE(generation_id, ?), updated_at = ? WHERE id = ?",
                (generation_id, now, payload.media_id),
            )
            await conn.commit()
            media = await self.get_media(payload.media_id)
        return GenerationOutput(
            id=output_id, generation_id=generation_id, media_id=payload.media_id,
            batch_index=batch_index, label=payload.label, availability="available",
            created_at=now, media=media,
        )

    async def soft_delete_generation(self, generation_id: str) -> Generation:
        async with _generation_lock():
            await self.get_generation_row(generation_id)
            conn = await self.manager.get_connection()
            now = now_iso()
            await conn.execute(
                "UPDATE generations SET deleted_at = ?, updated_at = ? WHERE id = ?",
                (now, now, generation_id),
            )
            # Media remains in the unified library; only the generation link is detached.
            await conn.execute(
                "UPDATE media_files SET generation_id = NULL, updated_at = ? WHERE generation_id = ?",
                (now, generation_id),
            )
            await conn.commit()
        return await self.get_generation(generation_id, include_deleted=True)

    async def reconcile_interrupted(self) -> int:
        """Mark unfinished generations honestly after an application restart.

        Local engines usually stop with the application and become ``interrupted``.
        Remote providers may still have executed the request, so those become
        ``outcome-unknown`` and are never auto-resubmitted.
        """
        async with _generation_lock():
            conn = await self.manager.get_connection()
            now = now_iso()
            cursor = await conn.execute(
                """UPDATE generations
                   SET status = 'outcome-unknown', updated_at = ?,
                       error_summary = COALESCE(error_summary, 'Application stopped before remote completion was recorded.')
                   WHERE status IN ('queued', 'running') AND deleted_at IS NULL
                     AND provider NOT IN ('comfyui', 'webui', 'local')""",
                (now,),
            )
            uncertain = cursor.rowcount
            cursor = await conn.execute(
                """UPDATE generations
                   SET status = 'interrupted', updated_at = ?,
                       error_summary = COALESCE(error_summary, 'Application stopped before completion was recorded.')
                   WHERE status IN ('queued', 'running') AND deleted_at IS NULL""",
                (now,),
            )
            interrupted = cursor.rowcount
            await conn.commit()
            return uncertain + interrupted
