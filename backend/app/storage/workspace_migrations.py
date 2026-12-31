"""Versioned local workspace schema migrations, keeping legacy tables intact."""

from __future__ import annotations

import aiosqlite

SCHEMA_VERSION = 6

WORKSPACE_TABLES = """
CREATE TABLE IF NOT EXISTS media_files (
    id TEXT PRIMARY KEY,
    legacy_asset_id TEXT UNIQUE,
    content_hash TEXT NOT NULL,
    filename TEXT NOT NULL,
    file_path TEXT NOT NULL,
    media_type TEXT NOT NULL,
    mime_type TEXT,
    extension TEXT,
    is_animated INTEGER NOT NULL DEFAULT 0,
    codec TEXT,
    byte_size INTEGER NOT NULL DEFAULT 0,
    width INTEGER,
    height INTEGER,
    source TEXT NOT NULL DEFAULT 'imported',
    origin_json TEXT NOT NULL DEFAULT '{}',
    project_id TEXT,
    generation_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_media_files_legacy
    ON media_files(legacy_asset_id) WHERE legacy_asset_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_media_files_created ON media_files(created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_media_files_hash ON media_files(content_hash);
CREATE INDEX IF NOT EXISTS idx_media_files_generation ON media_files(generation_id);
CREATE INDEX IF NOT EXISTS idx_media_files_project ON media_files(project_id);

CREATE TABLE IF NOT EXISTS generations (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    legacy_task_id TEXT UNIQUE,
    action TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    prompt TEXT NOT NULL DEFAULT '',
    negative_prompt TEXT,
    parameters_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'queued',
    parent_generation_id TEXT,
    started_at TEXT,
    finished_at TEXT,
    duration_ms INTEGER,
    error_summary TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_generations_legacy
    ON generations(legacy_task_id) WHERE legacy_task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_generations_created ON generations(created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_generations_project ON generations(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_generations_parent ON generations(parent_generation_id);

CREATE TABLE IF NOT EXISTS generation_sources (
    generation_id TEXT NOT NULL,
    media_id TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (generation_id, media_id),
    FOREIGN KEY (generation_id) REFERENCES generations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_generation_sources_media ON generation_sources(media_id);

CREATE TABLE IF NOT EXISTS generation_outputs (
    id TEXT PRIMARY KEY,
    generation_id TEXT NOT NULL,
    media_id TEXT,
    batch_index INTEGER NOT NULL,
    label TEXT,
    availability TEXT NOT NULL DEFAULT 'available',
    created_at TEXT NOT NULL,
    UNIQUE (generation_id, batch_index),
    FOREIGN KEY (generation_id) REFERENCES generations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_generation_outputs_media ON generation_outputs(media_id);

CREATE TABLE IF NOT EXISTS generation_costs (
    id TEXT PRIMARY KEY,
    generation_id TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    amount TEXT,
    currency TEXT,
    unit TEXT,
    note TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (generation_id) REFERENCES generations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_generation_costs_generation ON generation_costs(generation_id);

CREATE TABLE IF NOT EXISTS workspace_assets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'other',
    description TEXT,
    constraints_json TEXT NOT NULL DEFAULT '{}',
    project_id TEXT,
    current_version_number INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_workspace_assets_created ON workspace_assets(created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_workspace_assets_project ON workspace_assets(project_id);

CREATE TABLE IF NOT EXISTS asset_versions (
    id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL,
    version_number INTEGER NOT NULL,
    label TEXT,
    description TEXT,
    constraints_json TEXT NOT NULL DEFAULT '{}',
    source_generation_ids_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    UNIQUE (asset_id, version_number),
    FOREIGN KEY (asset_id) REFERENCES workspace_assets(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_asset_versions_asset ON asset_versions(asset_id, version_number DESC);

CREATE TABLE IF NOT EXISTS asset_version_media (
    asset_version_id TEXT NOT NULL,
    media_id TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (asset_version_id, media_id),
    FOREIGN KEY (asset_version_id) REFERENCES asset_versions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_asset_version_media_media ON asset_version_media(media_id);

CREATE TABLE IF NOT EXISTS media_references (
    id TEXT PRIMARY KEY,
    media_id TEXT NOT NULL,
    context_type TEXT NOT NULL,
    context_id TEXT,
    target TEXT,
    asset_version_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (asset_version_id) REFERENCES asset_versions(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_media_references_media ON media_references(media_id);
CREATE INDEX IF NOT EXISTS idx_media_references_version ON media_references(asset_version_id);
CREATE INDEX IF NOT EXISTS idx_media_references_context ON media_references(context_type, context_id);

CREATE TABLE IF NOT EXISTS collections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    project_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_collections_created ON collections(created_at DESC, id);

CREATE TABLE IF NOT EXISTS collection_items (
    id TEXT PRIMARY KEY,
    collection_id TEXT NOT NULL,
    item_type TEXT NOT NULL,
    item_id TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE (collection_id, item_type, item_id),
    FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collection_items_item ON collection_items(item_type, item_id);
CREATE INDEX IF NOT EXISTS idx_collection_items_order ON collection_items(collection_id, position, id);
"""


async def _columns(conn: aiosqlite.Connection, table: str) -> set[str]:
    async with conn.execute(f"PRAGMA table_info({table});") as cursor:
        return {row["name"] for row in await cursor.fetchall()}


def _normalize_media_type(value: str | None) -> str:
    from app.schemas.workspace import normalize_media_type

    return normalize_media_type(value)


async def _backfill_legacy_assets(conn: aiosqlite.Connection) -> None:
    """Create media records for legacy assets without changing legacy rows or files."""
    from datetime import datetime, timezone

    now = datetime.now(timezone.utc).isoformat()
    async with conn.execute(
        """SELECT id, project_id, filename, file_path, media_type, content_hash, byte_size,
                  width, height, created_at, media_json
           FROM assets
           WHERE id NOT IN (SELECT legacy_asset_id FROM media_files WHERE legacy_asset_id IS NOT NULL)"""
    ) as cursor:
        rows = await cursor.fetchall()
    for row in rows:
        try:
            import json as _json
            media_meta = _json.loads(row["media_json"] or "{}")
        except Exception:
            media_meta = {}
        await conn.execute(
            """INSERT INTO media_files (
                   id, legacy_asset_id, content_hash, filename, file_path, media_type,
                   mime_type, extension, is_animated, codec, byte_size, width, height,
                   source, origin_json, project_id, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'legacy_import', ?, ?, ?, ?)""",
            (
                f"media_{row['id']}",
                row["id"],
                row["content_hash"],
                row["filename"],
                row["file_path"],
                _normalize_media_type(row["media_type"]),
                media_meta.get("mime_type"),
                media_meta.get("extension"),
                1 if media_meta.get("is_animated") else 0,
                media_meta.get("codec"),
                row["byte_size"] or 0,
                row["width"],
                row["height"],
                _json.dumps({"legacy_asset": True}),
                row["project_id"],
                row["created_at"] or now,
                now,
            ),
        )


async def migrate_workspace_schema(conn: aiosqlite.Connection) -> None:
    """Apply additive workspace tables at PRAGMA user_version 6.

    Idempotent across restarts and safe for databases created by earlier versions.
    Legacy tables, rows and file paths are never rewritten.
    """
    async with conn.execute("PRAGMA user_version;") as cursor:
        row = await cursor.fetchone()
    version = int(row[0]) if row else 0
    if version < 6:
        await conn.executescript(WORKSPACE_TABLES)
        await _backfill_legacy_assets(conn)
        await conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION};")
        await conn.commit()
    else:
        # Idempotent repair for partially initialized workspace tables.
        await conn.executescript(WORKSPACE_TABLES)
        await conn.commit()
