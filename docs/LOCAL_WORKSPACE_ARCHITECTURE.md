# Local creative workspace architecture

**Scope:** unified local media and generation foundation (backend). This document records the
data model, migration strategy, storage rules and open decisions behind
[LOCAL_WORKSPACE_API.md](LOCAL_WORKSPACE_API.md). It does not define final Canvas
presentation schemas, Workflow/Lineage interaction design, cloud synchronization or Omera
integration.

## 1. Storage audit

| Existing element | Decision | Reason |
| --- | --- | --- |
| `backend/app/storage/db.py` (`berry.db`, `PRAGMA user_version = 5`) | Keep and extend to version 6 with additive tables | Existing `projects`, `assets`, `runs`, `tasks`, `task_events`, `workflow_events`, `cache_entries` and `agent_conversations` remain untouched; migrations are serialized by `DatabaseManager._initialization_lock`. |
| `backend/app/storage/asset_store.py` content-addressed files (`assets/{hash[:2]}/{hash}{ext}`) | Reuse as the physical media container | Atomic `tempfile` + `fsync` + `os.replace`, hash verification and bounded write stripes already satisfy durable media publication. Workspace records reference the same container without adding duplicate legacy rows. |
| Legacy `assets` rows | Preserve and map 1:1 to `media_files.legacy_asset_id` | Reversible mapping; legacy endpoints keep working; startup backfill is idempotent. Legacy asset writes through `AssetStore` mirror a workspace media record on a best-effort basis. |
| `backend/app/storage/task_store.py` creative tasks | Do not alter | Creative task state, events and redaction remain authoritative for execution. The workspace `generations` table is the creative data layer and is linked to tasks later through `legacy_task_id` when a runner integration stores one. |
| `backend/app/storage/project_store.py` | Do not alter | Projects remain optional document containers. Media/generation project association is an optional `project_id` reference, never a cascade owner. |
| `backend/app/core/creative_tasks.py` outputs | Not changed in this increment | Existing runners keep producing legacy assets; the workspace output API records media produced by new clients. Wiring runners to auto-create workspace generation records is a follow-up after the Desktop UI integration path. |
| `backend/app/api/creative.py`, `backend/app/main.py` asset routes | Keep unchanged | Backward compatibility for the current Desktop shell. New clients use `/api/v1/workspace`. |

## 2. Schema version 6

New tables are defined in `backend/app/storage/workspace_migrations.py`:

- `media_files` — durable local media records (content hash, managed relative path,
  detected MIME/extension/dimensions, availability derived from disk, optional
  `legacy_asset_id`, optional project/generation association, soft delete).
- `generations` — immutable creative operations plus mutable status/timing/error and
  soft delete; never stores credentials.
- `generation_sources` — ordered media inputs to a generation.
- `generation_outputs` — individual outputs in a batch with unique
  `(generation_id, batch_index)` and availability tombstone.
- `generation_costs` — optional, truthful cost records (amount may be `null`).
- `workspace_assets` — curated assets (`character`, `product`, `scene`, `style`,
  `other`) with display metadata and `current_version_number`.
- `asset_versions` — immutable revisions with ordered media pins and source
  generation references.
- `asset_version_media` — ordered media membership per version.
- `media_references` — explicit links from media to creative contexts; an optional
  `asset_version_id` pins an immutable asset version.
- `collections`, `collection_items` — user-managed organization of media and assets.

All tables use text ids (`media_`, `gen_`, `out_`, `asset_`, `assetver_`, `ref_`, `col_`,
`colitem_`, `cost_`). Ordering is deterministic by `(created_at DESC, id DESC)` and
paginated by opaque base64url cursors. Foreign keys avoid cascading deletes on media,
assets or projects so removing a container never deletes shared originals.

## 3. Migration strategy

1. `DatabaseManager._init_schema` runs the legacy schema creation/migrations exactly as
   before and commits at `user_version = 5`.
2. `migrate_workspace_schema` checks `PRAGMA user_version`; when below 6 it creates the
   additive tables, backfills `media_files` from every existing `assets` row (mapping
   `media_{legacy_asset_id}`), and commits `user_version = 6` in one transaction. When the
   database is already at 6 it re-runs `CREATE TABLE IF NOT EXISTS` as idempotent repair.
3. Legacy rows, canvas JSON, task records, cache rows and files are never rewritten or
   moved. Legacy `assets.media_type` values that are not one of the workspace media
   types (for example the historical `image/png` written by older runners) are mapped
   by the reversible mapping to `image` (or the matching prefix / `other`); the legacy
   `assets` row keeps its original value. A backup of the data directory before upgrade
   is sufficient for rollback: an earlier application ignores the new tables.
4. Migration tests build a pre-v5 SQLite fixture, verify legacy rows and files, verify
   the reversible mapping, and confirm a second migration does not duplicate mappings.

## 4. Reference and deletion rules

- **Distinct lifetime:** media exist independently of generations, assets, collections
  and references. Deleting a collection or reference removes membership only.
- **Explicit promotion:** only `POST /assets/promote` creates a curated asset; imports
  and generated outputs never create assets automatically.
- **Immutable versions:** `POST /assets/{id}/versions` appends a new version and
  updates `current_version_number`; old version rows and media pins are never changed.
- **Pinned references:** references that supply `asset_version_id` keep it forever.
  Asset metadata updates and new versions do not rewrite them. Changing a pin requires
  explicit delete + create by the caller.
- **Deletion protection:** `DELETE /media/{id}` refuses with `409` while referenced by
  generation outputs, asset versions, media references or collection items.
  `force=true` detaches references/collection items and tombstones generation outputs,
  but still refuses when an immutable asset version pins the media. Physical bytes are
  deleted only if no non-deleted media or legacy asset record shares the content hash.
- **Archiving:** deleting a generation or asset is a soft delete (`deleted_at`); rows
  remain queryable with `include_deleted=true` for provenance and pinned resolution.

## 5. Restart recovery

- `workspace_store.reconcile_interrupted()` runs during FastAPI lifespan startup after
  `task_store.reconcile_interrupted()`. Unfinished generations become `interrupted` for
  local providers or `outcome-unknown` for remote providers and are never
  auto-resubmitted. Terminal states are monotonic and guard against stale regressions.
- Media availability is computed from the managed container on each read; missing files
  are reported rather than fabricated. No placeholder bytes are written.
- Content-addressed publication is atomic (`fsync` + `os.replace`), so a crash cannot
  leave a partially published media file.

## 6. Security and privacy

- The workspace prefix is in `SENSITIVE_PREFIXES`, so mutations require the
  per-launch `X-Session-Token`; read endpoints remain readable like existing history
  endpoints. Trusted-origin validation and CORS are unchanged.
- Generation parameters are recursively sanitized: credential-like keys (`api_key`,
  `authorization`, `token`, `password`, `secret`, `cookie`, etc.) are removed and raw
  bearer/`sk-` values are redacted before persistence.
- Validation errors are scrubbed (`type`, `loc`, `msg` only) so request bodies, which
  may include uploaded data or secrets, are never echoed.
- Preview responses set inline disposition only for validated image/video MIME types
  and retain `Content-Security-Policy`, `X-Content-Type-Options: nosniff` and
  `X-Frame-Options: DENY`; download is always `attachment` with a sanitized filename.
  Only managed relative paths from the content-addressed container are served; no
  caller-supplied path is accepted.

## 7. Deferred intentionally

- Desktop UI presentation and final Canvas/Workflow/Lineage schemas.
- Cloud synchronization and Omera integration.
- Automatic runner-to-generation recording (existing creative runners still write
  legacy assets; future integration should create a `generations` record and outputs
  and recommend the existing asset mapping instead of duplicating media).
- SQLite FTS search, thumbnails and external-reference relinking.
- Write-side conflict handling for concurrent asset version creation beyond the
  in-process lock (single desktop backend process owns the database).
