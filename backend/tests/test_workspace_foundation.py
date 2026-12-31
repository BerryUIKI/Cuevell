"""Unified local creative workspace: schema, API, versions, deletion and recovery."""

from __future__ import annotations

import io
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app
from app.storage.asset_store import AssetStore
from app.storage.db import DatabaseManager
from app.storage.project_store import ProjectStore
from app.storage.workspace_store import WorkspaceStore


def image_bytes(width: int = 8, height: int = 6, color: str = "red", fmt: str = "PNG") -> bytes:
    output = io.BytesIO()
    image = Image.new("RGB", (width, height), color)
    image.save(output, format=fmt)
    image.close()
    return output.getvalue()


client = TestClient(app)


def _import(data: bytes | None = None, name: str = "fixture.png", **form: str) -> dict:
    data = data or image_bytes()
    response = client.post(
        "/api/v1/workspace/media/import",
        files={"file": (name, io.BytesIO(data), "image/png")},
        data=form,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _generation(**overrides) -> dict:
    payload = {
        "action": "txt2img",
        "provider": "fal_ai",
        "model": "flux-schnell",
        "prompt": "Studio product shot",
        "parameters": {"width": 1024, "height": 1024, "seed": 42},
    }
    payload.update(overrides)
    response = client.post("/api/v1/workspace/generations", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


# ---------------------------------------------------------------------------
# Migration and legacy preservation
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_v6_migration_preserves_legacy_rows_and_maps_assets(tmp_path: Path) -> None:
    db_path = tmp_path / "legacy.db"
    # Build a pre-v5 database by hand, matching the historical schema.
    conn = sqlite3.connect(db_path)
    conn.executescript(
        """
        CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, version INTEGER DEFAULT 1,
            canvas_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE assets (id TEXT PRIMARY KEY, project_id TEXT, filename TEXT NOT NULL,
            file_path TEXT NOT NULL, media_type TEXT NOT NULL, content_hash TEXT NOT NULL,
            byte_size INTEGER DEFAULT 0, width INTEGER, height INTEGER, created_at TEXT NOT NULL);
        CREATE TABLE runs (id TEXT PRIMARY KEY, project_id TEXT, target_node_id TEXT,
            status TEXT NOT NULL, created_at TEXT NOT NULL, finished_at TEXT);
        """
    )
    conn.execute(
        "INSERT INTO projects VALUES ('proj-legacy', 'Legacy', 1, '{\"nodes\": []}', '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')"
    )
    conn.execute(
        """INSERT INTO assets VALUES ('legacy-asset-1', 'proj-legacy', 'old.png', 'ab/abcdef.png',
            'image', 'abcdef', 12, 4, 3, '2026-01-01T00:00:00+00:00')"""
    )
    conn.execute("INSERT INTO runs VALUES ('run-1', 'proj-legacy', NULL, 'succeeded', '2026-01-01T00:00:00+00:00', NULL)")
    conn.execute("PRAGMA user_version = 5;")
    conn.commit()
    conn.close()

    manager = DatabaseManager(db_path)
    try:
        connection = await manager.get_connection()
        async with connection.execute("PRAGMA user_version;") as cursor:
            version = (await cursor.fetchone())[0]
        assert version == 6
        async with connection.execute("SELECT name FROM projects WHERE id = 'proj-legacy'") as cursor:
            assert (await cursor.fetchone())["name"] == "Legacy"
        async with connection.execute("SELECT * FROM assets WHERE id = 'legacy-asset-1'") as cursor:
            legacy = await cursor.fetchone()
        assert legacy["file_path"] == "ab/abcdef.png"
        async with connection.execute("SELECT * FROM media_files WHERE legacy_asset_id = 'legacy-asset-1'") as cursor:
            mapped = await cursor.fetchone()
        assert mapped["id"] == "media_legacy-asset-1"
        assert mapped["content_hash"] == "abcdef"
        assert mapped["source"] == "legacy_import"
        async with connection.execute("SELECT status FROM runs WHERE id = 'run-1'") as cursor:
            assert (await cursor.fetchone())["status"] == "succeeded"
    finally:
        await manager.close()


@pytest.mark.asyncio
async def test_migration_is_idempotent_and_does_not_duplicate_mappings(tmp_path: Path) -> None:
    manager = DatabaseManager(tmp_path / "repeat.db")
    try:
        conn = await manager.get_connection()
        await conn.execute(
            "INSERT INTO assets (id, filename, file_path, media_type, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ("legacy-2", "x.png", "aa/aa.png", "image", "aa", "2026-01-01T00:00:00+00:00"),
        )
        await conn.commit()
        await manager.close()
        manager2 = DatabaseManager(tmp_path / "repeat.db")
        conn2 = await manager2.get_connection()
        from app.storage.workspace_migrations import migrate_workspace_schema

        await migrate_workspace_schema(conn2)
        async with conn2.execute("SELECT COUNT(*) AS count FROM media_files WHERE legacy_asset_id = 'legacy-2'") as cursor:
            assert (await cursor.fetchone())["count"] == 1
        await manager2.close()
    finally:
        await manager.close()


@pytest.mark.asyncio
async def test_legacy_asset_store_writes_map_into_workspace_media(tmp_path: Path) -> None:
    manager = DatabaseManager(tmp_path / "mirror.db")
    store = AssetStore(manager, tmp_path)
    try:
        asset = await store.save_bytes(image_bytes(), "legacy.png", media_type="image")
        workspaces = WorkspaceStore(manager, asset_store=store)
        page = await workspaces.list_media()
        mapped = [item for item in page.items if item.legacy_asset_id == asset.id]
        assert len(mapped) == 1
        assert mapped[0].content_hash == asset.content_hash
        assert mapped[0].source == "legacy_import"
        assert mapped[0].legacy_asset_id == asset.id
    finally:
        await manager.close()


# ---------------------------------------------------------------------------
# Media registration, preview/download and pagination
# ---------------------------------------------------------------------------


def test_import_and_safe_preview_and_download() -> None:
    data = image_bytes(12, 7)
    media = _import(data, "hero shot.png")
    assert media["media_type"] == "image"
    assert media["mime_type"] == "image/png"
    assert media["width"] == 12 and media["height"] == 7
    assert media["available"] is True
    assert media["legacy_asset_id"] is None
    assert media["preview_url"].endswith("/preview")

    preview = client.get(f"/api/v1/workspace/media/{media['id']}/preview")
    assert preview.status_code == 200
    assert preview.content == data
    assert preview.headers["content-disposition"].startswith("inline")
    assert preview.headers["x-content-type-options"] == "nosniff"
    assert preview.headers["x-frame-options"] == "DENY"
    assert "default-src 'none'" in preview.headers["content-security-policy"]

    download = client.get(f"/api/v1/workspace/media/{media['id']}/download")
    assert download.status_code == 200
    assert download.content == data
    assert download.headers["content-disposition"].startswith("attachment")
    assert "hero_shot.png" in download.headers["content-disposition"]

    bad_variant = client.get(f"/api/v1/workspace/media/{media['id']}/preview?variant=full")
    assert bad_variant.status_code == 422


def test_import_rejects_active_content_and_never_persists_it() -> None:
    response = client.post(
        "/api/v1/workspace/media/import",
        files={"file": ("x.svg", io.BytesIO(b"<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>"), "image/svg+xml")},
    )
    assert response.status_code in (400, 422)
    page = client.get("/api/v1/workspace/media?search=x.svg").json()
    assert page["items"] == []


def test_missing_file_reported_and_preview_returns_404() -> None:
    media = _import()
    path = Path(__file__).resolve().parents[1] / "app" / "storage"
    # Remove the physical file via the store's data dir, not an arbitrary path.
    from app.storage.workspace_store import workspace_store

    absolute = workspace_store.asset_store.assets_dir / media["file_path"]
    absolute.unlink()
    fetched = client.get(f"/api/v1/workspace/media/{media['id']}").json()
    assert fetched["available"] is False
    assert fetched["preview_url"] is None
    assert client.get(f"/api/v1/workspace/media/{media['id']}/preview").status_code == 404
    assert client.get(f"/api/v1/workspace/media/{media['id']}/download").status_code == 404


def test_media_query_filters_and_cursor_pagination_are_stable() -> None:
    created = [_import(image_bytes(4 + index, 4, color=(index, 0, 0)))["id"] for index in range(5)]
    seen: list[str] = []
    cursor = None
    while True:
        query = f"/api/v1/workspace/media?limit=2" + (f"&cursor={cursor}" if cursor else "")
        page = client.get(query).json()
        seen.extend(item["id"] for item in page["items"])
        cursor = page["next_cursor"]
        if not cursor:
            break
    assert len(seen) == len(set(seen))
    assert set(created).issubset(set(seen))

    assert client.get("/api/v1/workspace/media?limit=0").status_code == 422
    assert client.get("/api/v1/workspace/media?limit=101").status_code == 422
    assert client.get("/api/v1/workspace/media?cursor=not-a-cursor").status_code == 422
    assert all(item["media_type"] == "video" for item in client.get("/api/v1/workspace/media?media_type=video").json()["items"])
    project = client.post("/api/v1/projects", json={"name": "Pagination scope"}).json()
    assert client.get(f"/api/v1/workspace/media?project_id={project['id']}").json()["items"] == []
    assert client.get("/api/v1/workspace/media?search=fixture").json()["items"]


# ---------------------------------------------------------------------------
# Generations, outputs, lineage, costs and sanitization
# ---------------------------------------------------------------------------


def test_generation_batch_outputs_lineage_and_sanitization() -> None:
    source = _import()
    parent = _generation(
        project_id=None,
        source_media_ids=[source["id"]],
        parameters={
            "seed": 42,
            "api_key": "sk-should-not-persist",
            "nested": {"Authorization": "Bearer abc", "prompt_weight": 2, "token": "secret"},
        },
    )
    assert parent["source_media_ids"] == [source["id"]]
    assert parent["parameters"] == {"seed": 42, "nested": {"prompt_weight": 2}}

    output_media = []
    for index in range(3):
        media = _import(image_bytes(6 + index, 6), f"out{index}.png", generation_id=parent["id"])
        output_media.append(media["id"])
    first = client.post(
        f"/api/v1/workspace/generations/{parent['id']}/outputs",
        json={"media_id": output_media[0]},
    )
    assert first.status_code == 201 and first.json()["batch_index"] == 0
    second = client.post(
        f"/api/v1/workspace/generations/{parent['id']}/outputs",
        json={"media_id": output_media[1], "batch_index": 5, "label": "variant B"},
    )
    assert second.status_code == 201 and second.json()["batch_index"] == 5
    duplicate = client.post(
        f"/api/v1/workspace/generations/{parent['id']}/outputs",
        json={"media_id": output_media[2], "batch_index": 5},
    )
    assert duplicate.status_code == 422

    child = _generation(
        parent_generation_id=parent["id"],
        source_media_ids=[output_media[0]],
        action="img2img",
        parameters={"denoise": 0.4},
    )
    assert child["parent_generation_id"] == parent["id"]
    full = client.get(f"/api/v1/workspace/generations/{parent['id']}").json()
    assert [output["batch_index"] for output in full["outputs"]] == [0, 5]
    assert full["outputs"][0]["media"]["id"] == output_media[0]
    assert client.get(f"/api/v1/workspace/generations?parent_id={parent['id']}").json()["items"][0]["id"] == child["id"]


def test_generation_status_transitions_costs_and_timeout_records() -> None:
    generation = _generation(status="queued")
    patched = client.patch(
        f"/api/v1/workspace/generations/{generation['id']}",
        json={
            "status": "running",
            "started_at": "2026-12-31T10:00:00+00:00",
            "cost_records": [{"provider": "fal_ai", "model": "flux-schnell", "amount": None, "currency": "USD", "unit": "image", "note": "pending"}],
        },
    )
    assert patched.status_code == 200
    finished = client.patch(
        f"/api/v1/workspace/generations/{generation['id']}",
        json={"status": "succeeded", "finished_at": "2026-12-31T10:00:05+00:00", "duration_ms": 5000},
    )
    assert finished.status_code == 200
    assert finished.json()["status"] == "succeeded"
    assert finished.json()["cost_records"][0]["amount"] is None
    regression = client.patch(
        f"/api/v1/workspace/generations/{generation['id']}", json={"status": "running"}
    )
    assert regression.status_code == 409


def test_generation_validation_and_bad_foreign_keys() -> None:
    assert client.post("/api/v1/workspace/generations", json={"action": "txt2img", "provider": "x", "model": "y", "source_media_ids": ["media_missing"]}).status_code == 422
    assert client.post("/api/v1/workspace/generations", json={"action": "txt2img", "provider": "x", "model": "y", "parent_generation_id": "gen_missing"}).status_code == 422
    assert client.get("/api/v1/workspace/generations/gen_missing").status_code == 404


def test_generation_list_pagination_filters() -> None:
    marker = "pagination-needle"
    ids = [_generation(prompt=marker + str(index))["id"] for index in range(3)]
    page = client.get("/api/v1/workspace/generations?limit=1").json()
    assert page["next_cursor"]
    summary = page["items"][0]
    assert summary["prompt_excerpt"].startswith(marker)
    assert "source_media_ids" not in summary
    assert set(ids).issuperset({summary["id"]})


# ---------------------------------------------------------------------------
# Assets, versions, promotion and pinned references
# ---------------------------------------------------------------------------


def test_explicit_promotion_immutable_versions_and_pinned_reference() -> None:
    media_v1 = _import(image_bytes(8, 8, "red"))
    media_v2 = _import(image_bytes(9, 9, "blue"))
    generation = _generation()
    promoted = client.post(
        "/api/v1/workspace/assets/promote",
        json={
            "media_id": media_v1["id"],
            "name": "Blue jacket character",
            "kind": "character",
            "description": "Navy jacket",
            "constraints": {"aspect": "1:1"},
            "source_generation_id": generation["id"],
        },
    )
    assert promoted.status_code == 201, promoted.text
    body = promoted.json()
    asset_id = body["asset"]["id"]
    version_one = body["version"]
    assert version_one["version_number"] == 1
    assert version_one["media_ids"] == [media_v1["id"]]
    assert version_one["source_generation_ids"] == [generation["id"]]
    assert body["asset"]["current_version_id"] == version_one["id"]

    # Media is never auto-promoted; exactly one asset exists for this explicit action.
    before = client.get("/api/v1/workspace/assets?limit=100").json()["items"]
    assert sum(1 for item in before if item["id"] == asset_id) == 1

    reference = client.post(
        "/api/v1/workspace/references",
        json={
            "media_id": media_v1["id"],
            "context_type": "canvas",
            "context_id": "canvas-1",
            "target": "instance-7",
            "asset_version_id": version_one["id"],
        },
    )
    assert reference.status_code == 201, reference.text
    reference_id = reference.json()["id"]

    new_version = client.post(
        f"/api/v1/workspace/assets/{asset_id}/versions",
        json={
            "media_ids": [media_v2["id"]],
            "label": "updated",
            "description": "Lighter jacket",
            "source_generation_ids": [generation["id"]],
        },
    )
    assert new_version.status_code == 201, new_version.text
    assert new_version.json()["version_number"] == 2
    assert new_version.json()["media_ids"] == [media_v2["id"]]

    # Old version is immutable and still pins its original media.
    old = client.get(f"/api/v1/workspace/assets/{asset_id}/versions/1").json()
    assert old["media_ids"] == [media_v1["id"]]
    assert old["label"] is None

    # The existing reference still pins version 1 after the asset updated.
    refs = client.get(f"/api/v1/workspace/references?asset_id={asset_id}").json()["items"]
    assert len(refs) == 1
    assert refs[0]["asset_version_id"] == version_one["id"]
    assert refs[0]["media_id"] == media_v1["id"]
    assert client.patch(
        f"/api/v1/workspace/references/{reference_id}",
        json={"target": "instance-8"},
    ).json()["asset_version_id"] == version_one["id"]

    updated = client.get(f"/api/v1/workspace/assets/{asset_id}").json()
    assert updated["current_version_number"] == 2
    assert updated["current_version_id"] == new_version.json()["id"]
    assert updated["current_version_id"] != version_one["id"]
    assert [version["version_number"] for version in updated["versions"]] == [2, 1]

    # Updating display metadata never rewrites a version.
    renamed = client.patch(f"/api/v1/workspace/assets/{asset_id}", json={"name": "Renamed", "description": "Only metadata"})
    assert renamed.status_code == 200
    assert client.get(f"/api/v1/workspace/assets/{asset_id}/versions/2").json()["media_ids"] == [media_v2["id"]]


def test_reference_validation_and_asset_version_validation() -> None:
    media_a = _import()
    media_b = _import(image_bytes(5, 5, "green"))
    asset = client.post(
        "/api/v1/workspace/assets/promote", json={"media_id": media_a["id"], "name": "Ref test"}
    ).json()
    version_id = asset["version"]["id"]
    mismatch = client.post(
        "/api/v1/workspace/references",
        json={"media_id": media_b["id"], "context_type": "canvas", "asset_version_id": version_id},
    )
    assert mismatch.status_code == 422
    missing_asset_version = client.post(
        f"/api/v1/workspace/assets/{asset['asset']['id']}/versions",
        json={"media_ids": ["media_missing"]},
    )
    assert missing_asset_version.status_code == 422
    # Promotion does not mutate source media.
    assert client.get(f"/api/v1/workspace/media/{media_a['id']}").status_code == 200
    # Invalid context type is rejected by schema validation.
    assert client.post(
        "/api/v1/workspace/references",
        json={"media_id": media_a["id"], "context_type": "unknown"},
    ).status_code == 422


def test_asset_archiving_keeps_versions_media_and_pinned_reference_resolvable() -> None:
    media = _import()
    promoted = client.post(
        "/api/v1/workspace/assets/promote", json={"media_id": media["id"], "name": "Archive me"}
    ).json()
    asset_id = promoted["asset"]["id"]
    version_id = promoted["version"]["id"]
    ref = client.post(
        "/api/v1/workspace/references",
        json={"media_id": media["id"], "context_type": "chat", "context_id": "thread-1", "asset_version_id": version_id},
    ).json()
    archived = client.delete(f"/api/v1/workspace/assets/{asset_id}")
    assert archived.status_code == 200 and archived.json()["deleted_at"]
    assert client.get(f"/api/v1/workspace/assets/{asset_id}").status_code == 404
    assert client.get(f"/api/v1/workspace/assets/{asset_id}?include_deleted=true").status_code == 200
    assert client.get(f"/api/v1/workspace/assets/{asset_id}/versions/1?include_deleted=true").status_code == 200
    assert client.get(f"/api/v1/workspace/media/{media['id']}").status_code == 200
    assert client.get(f"/api/v1/workspace/references?asset_id={asset_id}").json()["items"][0]["id"] == ref["id"]


# ---------------------------------------------------------------------------
# Collections
# ---------------------------------------------------------------------------


def test_collection_membership_is_explicit_and_removal_never_deletes_records() -> None:
    media = _import()
    promoted = client.post(
        "/api/v1/workspace/assets/promote", json={"media_id": media["id"], "name": "Collection asset"}
    ).json()
    asset_id = promoted["asset"]["id"]
    collection = client.post(
        "/api/v1/workspace/collections", json={"name": "Campaign", "description": "Launch"}
    )
    assert collection.status_code == 201
    collection_id = collection.json()["id"]
    first = client.post(
        f"/api/v1/workspace/collections/{collection_id}/items",
        json={"item_type": "media", "item_id": media["id"]},
    )
    assert first.status_code == 201
    again = client.post(
        f"/api/v1/workspace/collections/{collection_id}/items",
        json={"item_type": "media", "item_id": media["id"]},
    )
    assert again.json()["id"] == first.json()["id"]
    second = client.post(
        f"/api/v1/workspace/collections/{collection_id}/items",
        json={"item_type": "asset", "item_id": asset_id},
    )
    assert second.status_code == 201 and second.json()["position"] == 1
    detail = client.get(f"/api/v1/workspace/collections/{collection_id}").json()
    assert [item["item_id"] for item in detail["items"]] == [media["id"], asset_id]
    removed = client.delete(f"/api/v1/workspace/collections/{collection_id}/items/{first.json()['id']}")
    assert removed.status_code == 200
    assert client.get(f"/api/v1/workspace/media/{media['id']}").status_code == 200
    deleted = client.delete(f"/api/v1/workspace/collections/{collection_id}")
    assert deleted.status_code == 200
    assert client.get(f"/api/v1/workspace/collections/{collection_id}").status_code == 404
    assert client.get(f"/api/v1/workspace/assets/{asset_id}").status_code == 200


# ---------------------------------------------------------------------------
# Safe deletion and shared bytes
# ---------------------------------------------------------------------------


def test_delete_media_blocked_while_referenced_then_forced_detaches_truthfully() -> None:
    import os

    unique = image_bytes(17, 13, color=(17, 23, 31)) + os.urandom(16)
    # PNG decoding ignores trailing bytes; each test run gets unique bytes so
    # shared content-addressed storage is not reused by another test fixture.
    media = _import(unique)
    generation = _generation()
    output = client.post(
        f"/api/v1/workspace/generations/{generation['id']}/outputs", json={"media_id": media["id"]}
    ).json()
    reference = client.post(
        "/api/v1/workspace/references",
        json={"media_id": media["id"], "context_type": "canvas", "context_id": "c1", "target": "i1"},
    ).json()
    collection = client.post("/api/v1/workspace/collections", json={"name": "Blockers"}).json()
    item = client.post(
        f"/api/v1/workspace/collections/{collection['id']}/items",
        json={"item_type": "media", "item_id": media["id"]},
    ).json()
    blocked = client.delete(f"/api/v1/workspace/media/{media['id']}")
    assert blocked.status_code == 409
    body = blocked.json()
    kinds = {blocker["kind"] for blocker in body["blockers"]}
    assert {"generation_outputs", "media_references", "collection_items"}.issubset(kinds)
    # Nothing was detached by the refused attempt.
    assert client.get(f"/api/v1/workspace/media/{media['id']}").status_code == 200
    assert client.get(f"/api/v1/workspace/generations/{generation['id']}").json()["outputs"][0]["media_id"] == media["id"]

    forced = client.delete(f"/api/v1/workspace/media/{media['id']}?force=true")
    assert forced.status_code == 200, forced.text
    result = forced.json()
    assert result["deleted"] is True
    assert result["detached_references"] == 1
    assert result["detached_collection_items"] == 1
    assert result["tombstoned_outputs"] == 1
    assert result["physical_bytes_removed"] is True

    full = client.get(f"/api/v1/workspace/generations/{generation['id']}").json()
    assert full["outputs"][0]["media_id"] is None
    assert full["outputs"][0]["availability"] == "unavailable"
    assert client.get(f"/api/v1/workspace/media/{media['id']}").status_code == 404
    assert client.get(f"/api/v1/workspace/references?media_id={media['id']}").json()["items"] == []
    assert client.get(f"/api/v1/workspace/collections/{collection['id']}").json()["items"] == []
    assert output["id"]


def test_shared_content_bytes_survive_until_last_reference_deleted() -> None:
    data = image_bytes(10, 10, "purple")
    first = _import(data, "one.png")
    second = _import(data, "two.png")
    assert first["content_hash"] == second["content_hash"]
    absolute = Path(__file__).resolve().parents[1]
    from app.storage.workspace_store import workspace_store

    file_path = workspace_store.asset_store.assets_dir / first["file_path"]
    assert file_path.is_file()
    deleted_first = client.delete(f"/api/v1/workspace/media/{first['id']}").json()
    assert deleted_first["physical_bytes_removed"] is False
    assert file_path.is_file()
    deleted_second = client.delete(f"/api/v1/workspace/media/{second['id']}").json()
    assert deleted_second["physical_bytes_removed"] is True
    assert not file_path.exists()


def test_delete_generation_and_asset_never_delete_media() -> None:
    media = _import()
    generation = _generation()
    client.post(f"/api/v1/workspace/generations/{generation['id']}/outputs", json={"media_id": media["id"]})
    deleted_generation = client.delete(f"/api/v1/workspace/generations/{generation['id']}")
    assert deleted_generation.status_code == 200
    assert client.get(f"/api/v1/workspace/generations/{generation['id']}").status_code == 404
    assert client.get(f"/api/v1/workspace/generations/{generation['id']}?include_deleted=true").json()["deleted_at"]
    assert client.get(f"/api/v1/workspace/media/{media['id']}").status_code == 200
    # The output row remains tombstoned for truthful lineage.
    full = client.get(f"/api/v1/workspace/generations/{generation['id']}?include_deleted=true").json()
    assert full["outputs"][0]["media_id"] == media["id"]


# ---------------------------------------------------------------------------
# Restart recovery and session boundary
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_restart_reconciliation_marks_local_interrupted_and_remote_unknown(tmp_path: Path) -> None:
    from app.schemas.workspace import GenerationCreate
    from app.storage.workspace_store import WorkspaceStore

    manager = DatabaseManager(tmp_path / "recovery.db")
    try:
        store = WorkspaceStore(manager)
        remote = await store.create_generation(GenerationCreate(action="txt2img", provider="fal_ai", model="x", status="running"))
        local = await store.create_generation(GenerationCreate(action="txt2img", provider="comfyui", model="x", status="running"))
        queued = await store.create_generation(GenerationCreate(action="txt2img", provider="fal_ai", model="x", status="queued"))
        terminal = await store.create_generation(GenerationCreate(action="txt2img", provider="fal_ai", model="x", status="succeeded"))
        await manager.close()
        reopened = WorkspaceStore(DatabaseManager(tmp_path / "recovery.db"))
        assert await reopened.reconcile_interrupted() == 3
        assert (await reopened.get_generation(remote.id)).status == "outcome-unknown"
        assert (await reopened.get_generation(local.id)).status == "interrupted"
        assert (await reopened.get_generation(queued.id)).status == "outcome-unknown"
        assert (await reopened.get_generation(terminal.id)).status == "succeeded"
        assert await reopened.reconcile_interrupted() == 0
        await reopened.manager.close()
    finally:
        await manager.close()


def test_workspace_mutations_require_session_token() -> None:
    anonymous = TestClient(app, headers={"X-Session-Token": ""})
    assert anonymous.post("/api/v1/workspace/generations", json={"action": "txt2img", "provider": "x", "model": "y"}).status_code == 401
    assert anonymous.post("/api/v1/workspace/media/import", files={"file": ("x.png", io.BytesIO(image_bytes()), "image/png")}).status_code == 401
    assert anonymous.get("/api/v1/workspace/media").status_code == 200
    assert anonymous.get("/api/v1/workspace/generations").status_code == 200


def test_validation_errors_never_echo_secret_inputs() -> None:
    secret = "sk-super-secret-validation-value"
    response = client.post(
        "/api/v1/workspace/generations",
        json={"action": "txt2img", "provider": "x", "model": "y", "parameters": {"api_key": secret}, "status": "not-a-status"},
    )
    assert response.status_code == 422
    assert secret not in response.text
    assert "input" not in response.text
    # Sanitized parameters accept the key and drop it from persistence.
    created = client.post(
        "/api/v1/workspace/generations",
        json={"action": "txt2img", "provider": "x", "model": "y", "parameters": {"api_key": secret, "seed": 1}},
    )
    assert created.status_code == 201
    assert secret not in created.text
    assert created.json()["parameters"] == {"seed": 1}


def test_project_association_and_missing_project_rejected() -> None:
    project = client.post("/api/v1/projects", json={"name": "Optional project"}).json()
    media = _import(project_id=project["id"])
    assert media["project_id"] == project["id"]
    generation = _generation(project_id=project["id"])
    assert generation["project_id"] == project["id"]
    filtered = client.get(f"/api/v1/workspace/generations?project_id={project['id']}").json()
    assert any(item["id"] == generation["id"] for item in filtered["items"])
    missing = client.post("/api/v1/workspace/generations", json={"action": "txt2img", "provider": "x", "model": "y", "project_id": "missing"})
    assert missing.status_code == 422


@pytest.mark.asyncio
async def test_workspace_survives_store_reopen(tmp_path: Path) -> None:
    from app.schemas.workspace import AssetPromoteRequest, GenerationCreate, GenerationOutputCreate, MediaReferenceCreate

    manager = DatabaseManager(tmp_path / "reopen.db")
    try:
        store = WorkspaceStore(manager)
        media = await store.register_media_bytes(image_bytes(), "persisted.png")
        generation = await store.create_generation(GenerationCreate(action="txt2img", provider="fal_ai", model="m"))
        await store.add_generation_output(generation.id, GenerationOutputCreate(media_id=media.id, batch_index=0))
        promoted = await store.promote_media(AssetPromoteRequest(media_id=media.id, name="Persisted asset"))
        reference = await store.create_reference(MediaReferenceCreate(media_id=media.id, context_type="canvas", asset_version_id=promoted.version.id))
        await manager.close()

        reopened = WorkspaceStore(DatabaseManager(tmp_path / "reopen.db"))
        loaded_media = await reopened.get_media(media.id)
        assert loaded_media.filename == "persisted.png"
        assert loaded_media.available is True
        loaded_generation = await reopened.get_generation(generation.id)
        assert loaded_generation.outputs[0].media.id == media.id
        loaded_asset = await reopened.get_asset(promoted.asset.id)
        assert loaded_asset.current_version_id == promoted.version.id
        assert (await reopened.get_reference(reference.id)).asset_version_id == promoted.version.id
        await reopened.manager.close()
    finally:
        await manager.close()


def test_media_import_never_auto_promotes_to_curated_asset() -> None:
    before = len(client.get("/api/v1/workspace/assets?limit=100").json()["items"])
    _import(image_bytes(15, 9, "teal"))
    after = len(client.get("/api/v1/workspace/assets?limit=100").json()["items"])
    assert after == before


def test_generation_cursor_pagination_reaches_every_record_once() -> None:
    created = {_generation(prompt=f"page-{index}")["id"] for index in range(5)}
    seen: list[str] = []
    cursor = None
    for _ in range(10):
        query = "/api/v1/workspace/generations?limit=2" + (f"&cursor={cursor}" if cursor else "")
        page = client.get(query).json()
        seen.extend(item["id"] for item in page["items"])
        cursor = page["next_cursor"]
        if not cursor:
            break
    assert len(seen) == len(set(seen))
    assert created.issubset(set(seen))
    assert client.get("/api/v1/workspace/generations?cursor=bad").status_code == 422


def test_asset_versions_deduplicate_media_and_reject_empty_list() -> None:
    media = _import(image_bytes(11, 11, "orange"))
    promoted = client.post(
        "/api/v1/workspace/assets/promote", json={"media_id": media["id"], "name": "Dup"}
    ).json()
    asset_id = promoted["asset"]["id"]
    version = client.post(
        f"/api/v1/workspace/assets/{asset_id}/versions",
        json={"media_ids": [media["id"], media["id"]]},
    )
    assert version.status_code == 201
    assert version.json()["media_ids"] == [media["id"]]
    empty = client.post(f"/api/v1/workspace/assets/{asset_id}/versions", json={"media_ids": []})
    assert empty.status_code == 422


def test_collection_item_position_insert_and_bounds() -> None:
    first = _import(image_bytes(12, 12, "crimson"))
    second = _import(image_bytes(13, 13, "navy"))
    collection = client.post("/api/v1/workspace/collections", json={"name": "Ordered"}).json()
    client.post(f"/api/v1/workspace/collections/{collection['id']}/items", json={"item_type": "media", "item_id": first["id"]})
    inserted = client.post(
        f"/api/v1/workspace/collections/{collection['id']}/items",
        json={"item_type": "media", "item_id": second["id"], "position": 0},
    )
    assert inserted.status_code == 201 and inserted.json()["position"] == 0
    ordered = client.get(f"/api/v1/workspace/collections/{collection['id']}").json()["items"]
    assert [item["item_id"] for item in ordered] == [second["id"], first["id"]]
    missing = client.post(
        f"/api/v1/workspace/collections/{collection['id']}/items",
        json={"item_type": "media", "item_id": "media_missing"},
    )
    assert missing.status_code == 422


def test_delete_missing_on_disk_media_cleans_record() -> None:
    media = _import(image_bytes(16, 10, "silver"))
    from app.storage.workspace_store import workspace_store

    path = workspace_store.asset_store.assets_dir / media["file_path"]
    path.unlink()
    deleted = client.delete(f"/api/v1/workspace/media/{media['id']}")
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True
    assert client.get(f"/api/v1/workspace/media/{media['id']}").status_code == 404


@pytest.mark.asyncio
async def test_migration_preserves_project_canvas_and_task_data(tmp_path: Path) -> None:
    from app.schemas.project import ProjectCreate, ProjectUpdate

    manager = DatabaseManager(tmp_path / "project.db")
    try:
        projects = ProjectStore(manager)
        project = await projects.create_project(
            ProjectCreate(name="Kept", canvas={"version": 1, "nodes": [{"id": "n1"}], "edges": [], "viewport": {"x": 1, "y": 2, "zoom": 3}})
        )
        updated = await projects.update_project(
            project.id,
            ProjectUpdate(expected_revision=project.revision, canvas={"version": 1, "nodes": [{"id": "n2"}], "edges": [], "viewport": {"x": 4, "y": 5, "zoom": 6}}),
        )
        assert updated is not None
        await manager.close()
        reopened = DatabaseManager(tmp_path / "project.db")
        try:
            loaded = await ProjectStore(reopened).get_project(project.id)
            assert loaded is not None
            assert loaded.revision == 2
            assert loaded.canvas["nodes"] == [{"id": "n2"}]
            assert loaded.canvas["viewport"] == {"x": 4, "y": 5, "zoom": 6}
        finally:
            await reopened.close()
    finally:
        await manager.close()


def test_force_delete_still_protects_media_pinned_by_an_asset_version() -> None:
    media = _import(image_bytes(19, 11, "lime"))
    promoted = client.post(
        "/api/v1/workspace/assets/promote", json={"media_id": media["id"], "name": "Pinned"}
    ).json()
    client.post(
        "/api/v1/workspace/references",
        json={
            "media_id": media["id"],
            "context_type": "canvas",
            "asset_version_id": promoted["version"]["id"],
        },
    )
    blocked = client.delete(f"/api/v1/workspace/media/{media['id']}?force=true")
    assert blocked.status_code == 409
    assert [blocker["kind"] for blocker in blocked.json()["blockers"]] == ["asset_versions"]
    assert client.get(f"/api/v1/workspace/media/{media['id']}").status_code == 200
    assert client.get(f"/api/v1/workspace/references?media_id={media['id']}").json()["items"]


@pytest.mark.asyncio
async def test_legacy_media_type_values_are_normalized_for_workspace_reads(tmp_path: Path) -> None:
    manager = DatabaseManager(tmp_path / "normalize.db")
    try:
        conn = await manager.get_connection()
        await conn.execute(
            """INSERT INTO assets (id, filename, file_path, media_type, content_hash, created_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            ("legacy-mime", "webui.png", "cd/cd.png", "image/png", "cd", "2026-01-01T00:00:00+00:00"),
        )
        await conn.commit()
    finally:
        await manager.close()
    reopened = DatabaseManager(tmp_path / "normalize.db")
    try:
        conn = await reopened.get_connection()
        from app.storage.workspace_migrations import _backfill_legacy_assets

        await conn.execute("DELETE FROM media_files WHERE legacy_asset_id = 'legacy-mime'")
        await _backfill_legacy_assets(conn)
        await conn.commit()
        async with conn.execute("SELECT media_type FROM media_files WHERE legacy_asset_id = 'legacy-mime'") as cursor:
            assert (await cursor.fetchone())["media_type"] == "image"
        async with conn.execute("SELECT media_type FROM assets WHERE id = 'legacy-mime'") as cursor:
            assert (await cursor.fetchone())["media_type"] == "image/png"
    finally:
        await reopened.close()
