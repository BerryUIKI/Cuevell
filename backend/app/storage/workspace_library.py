"""Curated assets, immutable versions, media references and collections."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any
from weakref import WeakKeyDictionary

from app.core.workers import run_blocking
from app.schemas.workspace import (
    Asset,
    AssetPage,
    AssetPromoteRequest,
    AssetSummary,
    AssetUpdate,
    AssetVersion,
    AssetVersionCreate,
    AssetWithVersion,
    Collection,
    CollectionCreate,
    CollectionItem,
    CollectionItemCreate,
    CollectionPage,
    CollectionSummary,
    CollectionUpdate,
    DeletionBlocker,
    DeletionResult,
    MediaFile,
    MediaReference,
    MediaReferenceCreate,
    MediaReferencePage,
    MediaReferenceUpdate,
    sanitize_parameters,
)
from app.storage.workspace_common import (
    DeletionBlocked,
    WorkspaceNotFound,
    WorkspaceValidationError,
    decode_cursor,
    dumps,
    encode_cursor,
    loads,
    utc_now,
    validate_limit,
)

_ASSET_LOCK: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Lock] = WeakKeyDictionary()


def _asset_lock() -> asyncio.Lock:
    loop = asyncio.get_running_loop()
    lock = _ASSET_LOCK.get(loop)
    if lock is None:
        lock = asyncio.Lock()
        _ASSET_LOCK[loop] = lock
    return lock


class WorkspaceLibraryStoreMixin:
    """Library operations mixed into a store providing media helpers."""

    async def _version_from_row(self, row: Any) -> AssetVersion:
        conn = await self.manager.get_connection()
        async with conn.execute(
            "SELECT media_id FROM asset_version_media WHERE asset_version_id = ? ORDER BY position, media_id",
            (row["id"],),
        ) as cursor:
            media_ids = [item["media_id"] for item in await cursor.fetchall()]
        media: list[MediaFile] = []
        for media_id in media_ids:
            row_media = None
            async with conn.execute(
                "SELECT * FROM media_files WHERE id = ? AND deleted_at IS NULL", (media_id,)
            ) as cursor:
                row_media = await cursor.fetchone()
            if row_media is not None:
                available = await self._media_available(row_media)
                media.append(_media_from_row_public(row_media, available))
        return AssetVersion(
            id=row["id"], asset_id=row["asset_id"], version_number=row["version_number"],
            label=row["label"], description=row["description"],
            constraints=loads(row["constraints_json"], {}),
            source_generation_ids=loads(row["source_generation_ids_json"], []),
            media_ids=media_ids, media=media, created_at=row["created_at"],
        )

    async def _current_version_row(self, conn: Any, asset_id: str, version_number: int) -> Any:
        async with conn.execute(
            "SELECT * FROM asset_versions WHERE asset_id = ? AND version_number = ?",
            (asset_id, version_number),
        ) as cursor:
            row = await cursor.fetchone()
        if row is None:
            raise WorkspaceNotFound("Asset version not found")
        return row

    async def get_asset_row(self, asset_id: str, *, include_deleted: bool = False) -> Any:
        conn = await self.manager.get_connection()
        query = "SELECT * FROM workspace_assets WHERE id = ?"
        if not include_deleted:
            query += " AND deleted_at IS NULL"
        async with conn.execute(query, (asset_id,)) as cursor:
            row = await cursor.fetchone()
        if row is None:
            raise WorkspaceNotFound("Asset not found")
        return row

    async def get_asset(self, asset_id: str, *, include_deleted: bool = False) -> Asset:
        row = await self.get_asset_row(asset_id, include_deleted=include_deleted)
        conn = await self.manager.get_connection()
        async with conn.execute(
            "SELECT * FROM asset_versions WHERE asset_id = ? ORDER BY version_number DESC",
            (asset_id,),
        ) as cursor:
            version_rows = await cursor.fetchall()
        versions = [await self._version_from_row(version_row) for version_row in version_rows]
        current_id = versions[0].id if versions else None
        return Asset(
            id=row["id"], name=row["name"], kind=row["kind"], description=row["description"],
            constraints=loads(row["constraints_json"], {}), project_id=row["project_id"],
            current_version_number=row["current_version_number"] or 0,
            current_version_id=current_id, versions=versions,
            created_at=row["created_at"], updated_at=row["updated_at"], deleted_at=row["deleted_at"],
        )

    async def list_assets(
        self,
        *,
        kind: str | None = None,
        project_id: str | None = None,
        search: str | None = None,
        cursor: str | None = None,
        limit: int = 24,
    ) -> AssetPage:
        limit = validate_limit(limit)
        after = decode_cursor(cursor)
        conn = await self.manager.get_connection()
        clauses = ["deleted_at IS NULL"]
        params: list[Any] = []
        for column, value in (("kind", kind), ("project_id", project_id)):
            if value is not None:
                clauses.append(f"{column} = ?")
                params.append(value)
        if search:
            clauses.append("name LIKE ? ESCAPE '\\'")
            escaped = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            params.append(f"%{escaped}%")
        if after is not None:
            clauses.append("(created_at < ? OR (created_at = ? AND id < ?))")
            params.extend([after[0], after[0], after[1]])
        query = f"""SELECT a.*,
                       (SELECT COUNT(*) FROM asset_versions v WHERE v.asset_id = a.id) AS version_count,
                       (SELECT COUNT(*) FROM media_references r JOIN asset_versions v ON r.asset_version_id = v.id
                         WHERE v.asset_id = a.id) AS reference_count
                    FROM workspace_assets a WHERE {' AND '.join(clauses)}
                    ORDER BY a.created_at DESC, a.id DESC LIMIT ?"""
        params.append(limit + 1)
        async with conn.execute(query, params) as cursor_rows:
            rows = await cursor_rows.fetchall()
        page_rows = rows[:limit]
        items: list[AssetSummary] = []
        for row in page_rows:
            preview = await self._preview_media_id(conn, row["id"], row["current_version_number"])
            items.append(AssetSummary(
                id=row["id"], name=row["name"], kind=row["kind"], description=row["description"],
                project_id=row["project_id"], current_version_number=row["current_version_number"] or 0,
                current_version_id=await self._current_version_id(conn, row["id"], row["current_version_number"]),
                preview_media_id=preview, version_count=row["version_count"] or 0,
                reference_count=row["reference_count"] or 0,
                created_at=row["created_at"], updated_at=row["updated_at"],
            ))
        next_cursor = encode_cursor(page_rows[-1]["created_at"], page_rows[-1]["id"]) if len(rows) > limit else None
        return AssetPage(items=items, next_cursor=next_cursor)

    async def _current_version_id(self, conn: Any, asset_id: str, version_number: int) -> str | None:
        if not version_number:
            return None
        async with conn.execute(
            "SELECT id FROM asset_versions WHERE asset_id = ? AND version_number = ?",
            (asset_id, version_number),
        ) as cursor:
            row = await cursor.fetchone()
        return row["id"] if row else None

    async def _preview_media_id(self, conn: Any, asset_id: str, version_number: int) -> str | None:
        if not version_number:
            return None
        async with conn.execute(
            """SELECT m.media_id FROM asset_versions v
               JOIN asset_version_media m ON m.asset_version_id = v.id
               WHERE v.asset_id = ? AND v.version_number = ?
               ORDER BY m.position, m.media_id LIMIT 1""",
            (asset_id, version_number),
        ) as cursor:
            row = await cursor.fetchone()
        return row["media_id"] if row else None

    async def promote_media(self, payload: AssetPromoteRequest) -> AssetWithVersion:
        async with _asset_lock():
            media_row = await self.get_media_row(payload.media_id)
            conn = await self.manager.get_connection()
            if payload.source_generation_id is not None:
                try:
                    await self.get_generation_row(payload.source_generation_id)
                except WorkspaceNotFound:
                    raise WorkspaceValidationError("Source generation not found") from None
            now = utc_now()
            asset_id = f"asset_{uuid.uuid4()}"
            version_id = f"assetver_{uuid.uuid4()}"
            await conn.execute(
                """INSERT INTO workspace_assets (
                       id, name, kind, description, constraints_json, current_version_number,
                       created_at, updated_at
                   ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)""",
                (asset_id, payload.name, payload.kind, payload.description,
                 dumps(sanitize_parameters(payload.constraints)), now, now),
            )
            await conn.execute(
                """INSERT INTO asset_versions (
                       id, asset_id, version_number, label, description, constraints_json,
                       source_generation_ids_json, created_at
                   ) VALUES (?, ?, 1, ?, ?, ?, ?, ?)""",
                (version_id, asset_id, payload.label, payload.description,
                 dumps(sanitize_parameters(payload.constraints)),
                 dumps([payload.source_generation_id] if payload.source_generation_id else []), now),
            )
            await conn.execute(
                "INSERT INTO asset_version_media (asset_version_id, media_id, position) VALUES (?, ?, 0)",
                (version_id, media_row["id"]),
            )
            await conn.commit()
        asset = await self.get_asset(asset_id)
        return AssetWithVersion(asset=asset, version=asset.versions[0])

    async def create_asset_version(self, asset_id: str, payload: AssetVersionCreate) -> AssetVersion:
        async with _asset_lock():
            await self.get_asset_row(asset_id)
            conn = await self.manager.get_connection()
            media_ids = list(dict.fromkeys(payload.media_ids))
            if not media_ids:
                raise WorkspaceValidationError("At least one media_id is required")
            for media_id in media_ids:
                try:
                    await self.get_media_row(media_id)
                except WorkspaceNotFound:
                    raise WorkspaceValidationError(f"Media not found: {media_id}") from None
            for generation_id in payload.source_generation_ids:
                try:
                    await self.get_generation_row(generation_id)
                except WorkspaceNotFound:
                    raise WorkspaceValidationError(f"Source generation not found: {generation_id}") from None
            async with conn.execute(
                "SELECT COALESCE(MAX(version_number), 0) + 1 AS next_version FROM asset_versions WHERE asset_id = ?",
                (asset_id,),
            ) as cursor:
                version_number = int((await cursor.fetchone())["next_version"])
            version_id = f"assetver_{uuid.uuid4()}"
            now = utc_now()
            await conn.execute(
                """INSERT INTO asset_versions (
                       id, asset_id, version_number, label, description, constraints_json,
                       source_generation_ids_json, created_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (version_id, asset_id, version_number, payload.label, payload.description,
                 dumps(sanitize_parameters(payload.constraints)),
                 dumps(list(dict.fromkeys(payload.source_generation_ids))), now),
            )
            for position, media_id in enumerate(media_ids):
                await conn.execute(
                    "INSERT INTO asset_version_media (asset_version_id, media_id, position) VALUES (?, ?, ?)",
                    (version_id, media_id, position),
                )
            await conn.execute(
                "UPDATE workspace_assets SET current_version_number = ?, updated_at = ? WHERE id = ?",
                (version_number, now, asset_id),
            )
            await conn.commit()
            row = await self._current_version_row(conn, asset_id, version_number)
        return await self._version_from_row(row)

    async def get_asset_version(self, asset_id: str, version_number: int, *, include_deleted: bool = False) -> AssetVersion:
        await self.get_asset_row(asset_id, include_deleted=include_deleted)
        conn = await self.manager.get_connection()
        row = await self._current_version_row(conn, asset_id, version_number)
        return await self._version_from_row(row)

    async def update_asset(self, asset_id: str, payload: AssetUpdate) -> Asset:
        async with _asset_lock():
            await self.get_asset_row(asset_id)
            conn = await self.manager.get_connection()
            fields: dict[str, Any] = {}
            for field in ("name", "kind", "description"):
                value = getattr(payload, field)
                if value is not None:
                    fields[field] = value
            if payload.constraints is not None:
                fields["constraints_json"] = dumps(sanitize_parameters(payload.constraints))
            if fields:
                fields["updated_at"] = utc_now()
                assignments = ", ".join(f"{key} = ?" for key in fields)
                await conn.execute(
                    f"UPDATE workspace_assets SET {assignments} WHERE id = ?",
                    [*fields.values(), asset_id],
                )
                await conn.commit()
        return await self.get_asset(asset_id)

    async def archive_asset(self, asset_id: str) -> Asset:
        async with _asset_lock():
            await self.get_asset_row(asset_id)
            conn = await self.manager.get_connection()
            now = utc_now()
            await conn.execute(
                "UPDATE workspace_assets SET deleted_at = ?, updated_at = ? WHERE id = ?",
                (now, now, asset_id),
            )
            await conn.commit()
        return await self.get_asset(asset_id, include_deleted=True)

    async def create_reference(self, payload: MediaReferenceCreate) -> MediaReference:
        await self.get_media_row(payload.media_id)
        conn = await self.manager.get_connection()
        if payload.asset_version_id is not None:
            async with conn.execute(
                "SELECT id, asset_id FROM asset_versions WHERE id = ?", (payload.asset_version_id,)
            ) as cursor:
                version = await cursor.fetchone()
            if version is None:
                raise WorkspaceValidationError("Asset version not found")
            async with conn.execute(
                "SELECT 1 FROM asset_version_media WHERE asset_version_id = ? AND media_id = ?",
                (payload.asset_version_id, payload.media_id),
            ) as cursor:
                if await cursor.fetchone() is None:
                    raise WorkspaceValidationError("Media is not part of the pinned asset version")
        reference_id = f"ref_{uuid.uuid4()}"
        now = utc_now()
        await conn.execute(
            """INSERT INTO media_references (
                   id, media_id, context_type, context_id, target, asset_version_id, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (reference_id, payload.media_id, payload.context_type, payload.context_id,
             payload.target, payload.asset_version_id, now, now),
        )
        await conn.commit()
        return MediaReference(
            id=reference_id, media_id=payload.media_id, context_type=payload.context_type,
            context_id=payload.context_id, target=payload.target,
            asset_version_id=payload.asset_version_id, created_at=now, updated_at=now,
        )

    async def list_references(
        self,
        *,
        media_id: str | None = None,
        asset_id: str | None = None,
        asset_version_id: str | None = None,
        context_type: str | None = None,
        context_id: str | None = None,
        cursor: str | None = None,
        limit: int = 24,
    ) -> MediaReferencePage:
        limit = validate_limit(limit)
        after = decode_cursor(cursor)
        conn = await self.manager.get_connection()
        clauses = ["1 = 1"]
        params: list[Any] = []
        for column, value in (
            ("r.media_id", media_id), ("r.asset_version_id", asset_version_id),
            ("r.context_type", context_type), ("r.context_id", context_id),
        ):
            if value is not None:
                clauses.append(f"{column} = ?")
                params.append(value)
        if asset_id is not None:
            clauses.append("v.asset_id = ?")
            params.append(asset_id)
        if after is not None:
            clauses.append("(r.created_at < ? OR (r.created_at = ? AND r.id < ?))")
            params.extend([after[0], after[0], after[1]])
        query = f"""SELECT r.* FROM media_references r
                    LEFT JOIN asset_versions v ON r.asset_version_id = v.id
                    WHERE {' AND '.join(clauses)}
                    ORDER BY r.created_at DESC, r.id DESC LIMIT ?"""
        params.append(limit + 1)
        async with conn.execute(query, params) as cursor_rows:
            rows = await cursor_rows.fetchall()
        page_rows = rows[:limit]
        items = [MediaReference(
            id=row["id"], media_id=row["media_id"], context_type=row["context_type"],
            context_id=row["context_id"], target=row["target"],
            asset_version_id=row["asset_version_id"], created_at=row["created_at"],
            updated_at=row["updated_at"],
        ) for row in page_rows]
        next_cursor = encode_cursor(page_rows[-1]["created_at"], page_rows[-1]["id"]) if len(rows) > limit else None
        return MediaReferencePage(items=items, next_cursor=next_cursor)

    async def get_reference(self, reference_id: str) -> MediaReference:
        conn = await self.manager.get_connection()
        async with conn.execute("SELECT * FROM media_references WHERE id = ?", (reference_id,)) as cursor:
            row = await cursor.fetchone()
        if row is None:
            raise WorkspaceNotFound("Reference not found")
        return MediaReference(
            id=row["id"], media_id=row["media_id"], context_type=row["context_type"],
            context_id=row["context_id"], target=row["target"],
            asset_version_id=row["asset_version_id"], created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    async def update_reference(self, reference_id: str, payload: MediaReferenceUpdate) -> MediaReference:
        existing = await self.get_reference(reference_id)
        conn = await self.manager.get_connection()
        fields: dict[str, Any] = {"updated_at": utc_now()}
        if payload.context_id is not None:
            fields["context_id"] = payload.context_id
        if payload.target is not None:
            fields["target"] = payload.target
        assignments = ", ".join(f"{key} = ?" for key in fields)
        await conn.execute(
            f"UPDATE media_references SET {assignments} WHERE id = ?",
            [*fields.values(), reference_id],
        )
        await conn.commit()
        return await self.get_reference(reference_id)

    async def delete_reference(self, reference_id: str) -> dict[str, bool]:
        await self.get_reference(reference_id)
        conn = await self.manager.get_connection()
        await conn.execute("DELETE FROM media_references WHERE id = ?", (reference_id,))
        await conn.commit()
        return {"deleted": True}

    async def create_collection(self, payload: CollectionCreate) -> Collection:
        conn = await self.manager.get_connection()
        if not await self._project_exists(conn, payload.project_id):
            raise WorkspaceValidationError("Project not found")
        collection_id = f"col_{uuid.uuid4()}"
        now = utc_now()
        await conn.execute(
            """INSERT INTO collections (id, name, description, project_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (collection_id, payload.name, payload.description, payload.project_id, now, now),
        )
        await conn.commit()
        return await self.get_collection(collection_id)

    async def get_collection(self, collection_id: str) -> Collection:
        conn = await self.manager.get_connection()
        async with conn.execute(
            "SELECT * FROM collections WHERE id = ? AND deleted_at IS NULL", (collection_id,)
        ) as cursor:
            row = await cursor.fetchone()
        if row is None:
            raise WorkspaceNotFound("Collection not found")
        async with conn.execute(
            "SELECT * FROM collection_items WHERE collection_id = ? ORDER BY position, id",
            (collection_id,),
        ) as cursor:
            item_rows = await cursor.fetchall()
        items = [CollectionItem(
            id=item["id"], collection_id=item["collection_id"], item_type=item["item_type"],
            item_id=item["item_id"], position=item["position"], created_at=item["created_at"],
        ) for item in item_rows]
        return Collection(
            id=row["id"], name=row["name"], description=row["description"],
            project_id=row["project_id"], items=items, created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    async def list_collections(
        self, *, project_id: str | None = None, cursor: str | None = None, limit: int = 24
    ) -> CollectionPage:
        limit = validate_limit(limit)
        after = decode_cursor(cursor)
        conn = await self.manager.get_connection()
        clauses = ["c.deleted_at IS NULL"]
        params: list[Any] = []
        if project_id is not None:
            clauses.append("c.project_id = ?")
            params.append(project_id)
        if after is not None:
            clauses.append("(c.created_at < ? OR (c.created_at = ? AND c.id < ?))")
            params.extend([after[0], after[0], after[1]])
        query = f"""SELECT c.*,
                       (SELECT COUNT(*) FROM collection_items i WHERE i.collection_id = c.id) AS item_count
                    FROM collections c WHERE {' AND '.join(clauses)}
                    ORDER BY c.created_at DESC, c.id DESC LIMIT ?"""
        params.append(limit + 1)
        async with conn.execute(query, params) as cursor_rows:
            rows = await cursor_rows.fetchall()
        page_rows = rows[:limit]
        items = [CollectionSummary(
            id=row["id"], name=row["name"], description=row["description"],
            project_id=row["project_id"], item_count=row["item_count"] or 0,
            created_at=row["created_at"], updated_at=row["updated_at"],
        ) for row in page_rows]
        next_cursor = encode_cursor(page_rows[-1]["created_at"], page_rows[-1]["id"]) if len(rows) > limit else None
        return CollectionPage(items=items, next_cursor=next_cursor)

    async def update_collection(self, collection_id: str, payload: CollectionUpdate) -> Collection:
        await self.get_collection(collection_id)
        conn = await self.manager.get_connection()
        fields: dict[str, Any] = {"updated_at": utc_now()}
        if payload.name is not None:
            fields["name"] = payload.name
        if payload.description is not None:
            fields["description"] = payload.description
        assignments = ", ".join(f"{key} = ?" for key in fields)
        await conn.execute(
            f"UPDATE collections SET {assignments} WHERE id = ?",
            [*fields.values(), collection_id],
        )
        await conn.commit()
        return await self.get_collection(collection_id)

    async def delete_collection(self, collection_id: str) -> dict[str, bool]:
        await self.get_collection(collection_id)
        conn = await self.manager.get_connection()
        now = utc_now()
        await conn.execute(
            "UPDATE collections SET deleted_at = ?, updated_at = ? WHERE id = ?",
            (now, now, collection_id),
        )
        await conn.execute("DELETE FROM collection_items WHERE collection_id = ?", (collection_id,))
        await conn.commit()
        return {"deleted": True}

    async def add_collection_item(self, collection_id: str, payload: CollectionItemCreate) -> CollectionItem:
        await self.get_collection(collection_id)
        conn = await self.manager.get_connection()
        if payload.item_type == "media":
            try:
                await self.get_media_row(payload.item_id)
            except WorkspaceNotFound:
                raise WorkspaceValidationError("Collection media not found") from None
        else:
            try:
                await self.get_asset_row(payload.item_id)
            except WorkspaceNotFound:
                raise WorkspaceValidationError("Collection asset not found") from None
        async with conn.execute(
            "SELECT * FROM collection_items WHERE collection_id = ? AND item_type = ? AND item_id = ?",
            (collection_id, payload.item_type, payload.item_id),
        ) as cursor:
            existing = await cursor.fetchone()
        if existing is not None:
            return CollectionItem(
                id=existing["id"], collection_id=existing["collection_id"],
                item_type=existing["item_type"], item_id=existing["item_id"],
                position=existing["position"], created_at=existing["created_at"],
            )
        position = payload.position
        if position is None:
            async with conn.execute(
                "SELECT COALESCE(MAX(position), -1) + 1 AS next_position FROM collection_items WHERE collection_id = ?",
                (collection_id,),
            ) as cursor:
                position = int((await cursor.fetchone())["next_position"])
        else:
            await conn.execute(
                "UPDATE collection_items SET position = position + 1 WHERE collection_id = ? AND position >= ?",
                (collection_id, position),
            )
        item_id = f"colitem_{uuid.uuid4()}"
        now = utc_now()
        await conn.execute(
            """INSERT INTO collection_items (id, collection_id, item_type, item_id, position, created_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (item_id, collection_id, payload.item_type, payload.item_id, position, now),
        )
        await conn.execute("UPDATE collections SET updated_at = ? WHERE id = ?", (now, collection_id))
        await conn.commit()
        return CollectionItem(
            id=item_id, collection_id=collection_id, item_type=payload.item_type,
            item_id=payload.item_id, position=position, created_at=now,
        )

    async def remove_collection_item(self, collection_id: str, item_id: str) -> dict[str, bool]:
        await self.get_collection(collection_id)
        conn = await self.manager.get_connection()
        cursor = await conn.execute(
            "DELETE FROM collection_items WHERE collection_id = ? AND id = ?",
            (collection_id, item_id),
        )
        if cursor.rowcount == 0:
            raise WorkspaceNotFound("Collection item not found")
        await conn.execute(
            "UPDATE collections SET updated_at = ? WHERE id = ?", (utc_now(), collection_id)
        )
        await conn.commit()
        return {"deleted": True}

    async def _reference_blockers(self, conn: Any, media_id: str) -> list[DeletionBlocker]:
        blockers: list[DeletionBlocker] = []
        async with conn.execute(
            "SELECT id FROM generation_outputs WHERE media_id = ?", (media_id,)
        ) as cursor:
            ids = [row["id"] for row in await cursor.fetchall()]
        if ids:
            blockers.append(DeletionBlocker(kind="generation_outputs", count=len(ids), ids=ids[:20]))
        async with conn.execute(
            "SELECT DISTINCT asset_id FROM asset_version_media m JOIN asset_versions v ON m.asset_version_id = v.id WHERE m.media_id = ?",
            (media_id,),
        ) as cursor:
            ids = [row["asset_id"] for row in await cursor.fetchall()]
        if ids:
            blockers.append(DeletionBlocker(kind="asset_versions", count=len(ids), ids=ids[:20]))
        async with conn.execute(
            "SELECT id FROM media_references WHERE media_id = ?", (media_id,)
        ) as cursor:
            ids = [row["id"] for row in await cursor.fetchall()]
        if ids:
            blockers.append(DeletionBlocker(kind="media_references", count=len(ids), ids=ids[:20]))
        async with conn.execute(
            "SELECT id FROM collection_items WHERE item_type = 'media' AND item_id = ?", (media_id,)
        ) as cursor:
            ids = [row["id"] for row in await cursor.fetchall()]
        if ids:
            blockers.append(DeletionBlocker(kind="collection_items", count=len(ids), ids=ids[:20]))
        return blockers

    async def delete_media(self, media_id: str, *, force: bool = False) -> DeletionResult:
        async with _asset_lock():
            row = await self.get_media_row(media_id)
            conn = await self.manager.get_connection()
            blockers = await self._reference_blockers(conn, media_id)
            if blockers and not force:
                raise DeletionBlocked([blocker.model_dump() for blocker in blockers])
            if force:
                immutable = [blocker for blocker in blockers if blocker.kind == "asset_versions"]
                if immutable:
                    raise DeletionBlocked([blocker.model_dump() for blocker in immutable])
            now = utc_now()
            detached_references = 0
            detached_collection_items = 0
            tombstoned_outputs = 0
            cursor = await conn.execute(
                "DELETE FROM media_references WHERE media_id = ?", (media_id,)
            )
            detached_references = cursor.rowcount
            cursor = await conn.execute(
                "DELETE FROM collection_items WHERE item_type = 'media' AND item_id = ?",
                (media_id,),
            )
            detached_collection_items = cursor.rowcount
            if force:
                cursor = await conn.execute(
                    """UPDATE generation_outputs SET media_id = NULL, availability = 'unavailable'
                       WHERE media_id = ?""",
                    (media_id,),
                )
                tombstoned_outputs = cursor.rowcount
            await conn.execute(
                "UPDATE media_files SET deleted_at = ?, updated_at = ? WHERE id = ?",
                (now, now, media_id),
            )
            await conn.commit()
            content_hash = row["content_hash"]
            file_path = row["file_path"]
            physical_removed = await self._remove_bytes_if_unshared(conn, content_hash, file_path)
        return DeletionResult(
            deleted=True, id=media_id, detached_references=detached_references,
            detached_collection_items=detached_collection_items,
            tombstoned_outputs=tombstoned_outputs, physical_bytes_removed=physical_removed,
        )

    async def _remove_bytes_if_unshared(self, conn: Any, content_hash: str, file_path: str) -> bool:
        async with conn.execute(
            "SELECT 1 FROM media_files WHERE content_hash = ? AND deleted_at IS NULL LIMIT 1",
            (content_hash,),
        ) as cursor:
            if await cursor.fetchone() is not None:
                return False
        async with conn.execute(
            "SELECT 1 FROM assets WHERE content_hash = ? LIMIT 1", (content_hash,)
        ) as cursor:
            legacy = await cursor.fetchone()
        if legacy is not None:
            return False
        path = self.asset_store.assets_dir / file_path
        try:
            await run_blocking(path.unlink)
            return True
        except FileNotFoundError:
            return False
        except OSError:
            return False


def _media_from_row_public(row: Any, available: bool) -> MediaFile:
    from app.storage.workspace_media import _media_from_row

    return _media_from_row(row, available=available)


WorkspaceLibraryStore = WorkspaceLibraryStoreMixin
