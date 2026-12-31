# Local creative workspace API contract

**Status:** v1 local API contract, implemented in backend (`backend/app/api/workspace.py`).
**Scope:** unified local media and generation foundation. Creative data is local only;
there is no synchronization, no Omera integration and no frontend presentation change in
this increment. This document is deliberately published before the implementation
increment lands so the Desktop UI Agent can integrate independently.

The route prefix is `/api/v1/workspace`. All routes are served by the existing loopback
FastAPI backend and are subject to the existing origin check and per-launch session
token: mutations require `X-Session-Token`, and `GET` requests remain readable like the
other history routes. Responses are JSON except binary content routes.

The legacy `/api/v1/projects`, `/api/v1/assets` and `/api/v1/creative/*` routes remain
available unchanged. New UI should prefer `/api/v1/workspace`; existing clients do not
need to migrate at once.

## 1. Domain objects

| Object | Meaning | Key rules |
| --- | --- | --- |
| `MediaFile` | One locally stored file and its metadata. | Content-addressed by SHA-256 inside the managed data directory. Stable id. Availability (`available`, `missing`) is reported, never fabricated. |
| `Generation` | One creation operation: model, provider, parameters, prompt, status, timing and available cost records. | Links optional project, source media and parent generation. Never stores API keys, account credentials or raw authorization headers. |
| `GenerationOutput` | One output belonging to a generation batch, with batch index. | One generation may have zero or many outputs. Outputs reference a managed `MediaFile`. |
| `Asset` | A deliberately curated reusable creative resource. | Only explicit user action creates an asset; media are never auto-promoted. Carries kind (`character`, `product`, `scene`, `style`, `other`), description and constraints. |
| `AssetVersion` | An immutable revision of an asset. | Versions pin specific media and optional source generation. Existing versions are never rewritten. An update creates a new version. |
| `MediaReference` | An explicit link from media to a creative context. | Context is `project`, `chat`, `canvas`, `work`, `generation`, `asset_version` or `collection`. Removing a reference never deletes media. Targets such as canvas instances are opaque caller strings. |
| `Collection` | User-managed organization of media and assets. | Membership is explicit and ordered. Removing membership never deletes members. Optional project association. |

## 2. Media and safe file access

- `GET /api/v1/workspace/media?media_type=&project_id=&generation_id=&source=&available=&search=&cursor=&limit=`
  returns `{ "items": MediaFile[], "next_cursor": string | null }`. `limit` is 1–100
  (default 24). Ordered newest-first, deterministic by `(created_at, id)`.
- `GET /api/v1/workspace/media/{media_id}` returns one `MediaFile` or 404.
- `GET /api/v1/workspace/media/{media_id}/preview` returns a safe inline representation
  with `Content-Disposition: inline`, restricted MIME type and the existing media
  security headers (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`). It never serves arbitrary paths or user-provided MIME. For
  image/video media it serves the original bytes with their detected MIME; otherwise it
  returns 415. Missing files return 404 without creating placeholder bytes.
- `GET /api/v1/workspace/media/{media_id}/download` returns the original with
  `Content-Disposition: attachment` and the sanitized original filename. Missing files
  return 404.
- Preview and download accept `?variant=thumbnail` only when no thumbnail is required for
  the current increment: the variant parameter is validated but currently returns the
  original for images. Unknown variants return 422. This keeps the URL stable for a later
  thumbnail cache without changing the contract.
- Media availability is computed live from the managed container directory. If a file is
  missing from disk, the record remains in the library with `available: false` so it can
  be reported or relinked later; deletion is the only operation that removes records.
- Imported user files are validated with the existing media validator (PNG, JPEG, WebP,
  GIF, MP4, WebM; active content such as HTML/SVG rejected; bounded bytes and pixels).

## 3. Generations

- `POST /api/v1/workspace/generations` accepts:

```json
{
  "project_id": null,
  "action": "txt2img",
  "provider": "fal_ai",
  "model": "flux-schnell",
  "prompt": "A studio product shot",
  "negative_prompt": null,
  "parameters": {"width": 1024, "height": 1024, "seed": 42},
  "status": "queued",
  "source_media_ids": ["media_..."],
  "parent_generation_id": null
}
```

  `parameters` is an arbitrary JSON object, but credential-like keys (`api_key`,
  `apikey`, `access_token`, `token`, `authorization`, `password`, `secret`, nested
  variants) are removed recursively before persistence. The response is the stored
  `Generation` with 201. `source_media_ids` reference existing media; a missing id returns
  422. `parent_generation_id` must exist and must not equal the generation being created.
- `GET /api/v1/workspace/generations?project_id=&status=&model=&provider=&parent_id=&cursor=&limit=`
  returns `{ "items": GenerationSummary[], "next_cursor": string | null }`. Summaries
  include `output_count`, prompt excerpt, model, provider, status and timestamps.
- `GET /api/v1/workspace/generations/{generation_id}` returns the full generation with
  outputs, source media and cost records, or 404.
- `POST /api/v1/workspace/generations/{generation_id}/outputs` registers one output in
  a generation batch: `{ "media_id": "...", "batch_index": 0, "label": null }`.
  `batch_index` is non-negative and unique within the generation; an omitted index uses
  the next free slot. Returns the created `GenerationOutput` with 201.
- `PATCH /api/v1/workspace/generations/{generation_id}` records status, timing and
  available cost records: `status`, `started_at`, `finished_at`, `duration_ms`,
  `error_summary`, `cost_records: [{ "provider", "model", "amount", "currency",
  "unit", "note" }]`. Cost records are optional and truthful: unknown amounts stay
  `amount: null`. Status transitions are monotonic: terminal states (`succeeded`,
  `failed`, `cancelled`, `outcome-unknown`, `interrupted`) cannot return to
  `queued`/`running`. `outcome-unknown` is preserved on restart rather than treated as
  failed.
- `DELETE /api/v1/workspace/generations/{generation_id}` soft-deletes a generation
  (sets `deleted_at`) and detaches nothing from media. By default public list/get return
  404; `include_deleted=true` returns it marked `deleted`. Output media remain in the
  unified media library and can be referenced elsewhere.

## 4. Assets, versions and promotion

- `POST /api/v1/workspace/assets/promote` explicitly promotes one media into a curated
  asset and creates its first immutable version:

```json
{
  "media_id": "media_...",
  "name": "Blue jacket character",
  "kind": "character",
  "description": "Navy jacket, 20s, short hair",
  "constraints": {"aspect": "1:1", "style": "clean studio"},
  "source_generation_id": null,
  "label": "initial"
}
```

  Returns `{ "asset": Asset, "version": AssetVersion }` with 201. Promotion never
  modifies the source media and never changes any pinned reference. Existing promoted
  media may be promoted again as a new asset; the operation is explicit, not automatic.
- `GET /api/v1/workspace/assets?kind=&project_id=&search=&cursor=&limit=` returns
  `{ "items": AssetSummary[], "next_cursor": ... }`. Summaries include current version
  number, first preview media id and usage counts.
- `GET /api/v1/workspace/assets/{asset_id}` returns `Asset` with `versions` ordered
  newest-first and `current_version_id`.
- `GET /api/v1/workspace/assets/{asset_id}/versions/{version_number}` returns one
  `AssetVersion`.
- `POST /api/v1/workspace/assets/{asset_id}/versions` appends a new immutable version
  with `{ "media_ids": [...], "source_generation_ids": [...], "label": null,
  "description": null, "constraints": {} }`. `media_ids` must be non-empty and refer to
  existing media. Returns the new version with 201. The old version and its media stay
  unchanged.
- `PATCH /api/v1/workspace/assets/{asset_id}` updates only display metadata (`name`,
  `description`, `kind`, `constraints`). It never edits a version.
- `DELETE /api/v1/workspace/assets/{asset_id}` archives the asset by default
  (`deleted_at` set); media and versions remain, existing pinned references remain
  resolvable through `include_deleted=true` and continue to pin their versions. It never
  deletes media or versions.

## 5. Media references and pinned versions

A reference is `{ id, media_id, context_type, context_id, target, pinned_asset_version_id,
created_at }`. `target` is an opaque caller string (for example a canvas instance id).
It is never interpreted by the backend and never freezes a Canvas presentation schema.

- `POST /api/v1/workspace/references` creates a reference: `{ "media_id": "...",
  "context_type": "canvas", "context_id": "canvas-1", "target": "instance-7",
  "asset_version_id": null }`. When `asset_version_id` is supplied, the media must be
  one of that version's media; the reference then pins that immutable version. Returns
  201.
- `GET /api/v1/workspace/references?media_id=&asset_id=&asset_version_id=&context_type=&context_id=&cursor=&limit=`
  lists references. `asset_id` resolves to that asset's id; references pin the exact
  `asset_version_id` they were created with.
- `PATCH /api/v1/workspace/references/{reference_id}` can change only `target` and
  `context_id`; it cannot silently re-pin a version or change media. To change media or
  pin a newer version, delete the reference and create a new one (explicit user action).
- `DELETE /api/v1/workspace/references/{reference_id}` removes the reference only.
- Asset updates never rewrite pinned references: when an asset gets version 2, a
  reference created with version 1 still returns `pinned_asset_version_id` = version 1
  and its version's original media snapshot. Updating a reference to a newer version is
  always an explicit create/replace by the caller.

## 6. Collections

- `POST /api/v1/workspace/collections` with `{ "name", "description": null,
  "project_id": null }` returns 201.
- `GET /api/v1/workspace/collections?project_id=&cursor=&limit=` returns page.
- `GET /api/v1/workspace/collections/{collection_id}` returns collection with ordered
  items (media/asset references).
- `POST /api/v1/workspace/collections/{collection_id}/items` with `{ "item_type":
  "media" | "asset", "item_id": "...", "position": null }` appends or inserts. A
  duplicate member is idempotent and returns the existing item; a missing media/asset
  returns 422.
- `DELETE /api/v1/workspace/collections/{collection_id}/items/{item_id}` removes only
  membership.
- `PATCH /api/v1/workspace/collections/{collection_id}` renames or edits description;
  `DELETE` removes the collection and its memberships only, never member media/assets.

## 7. Safe deletion and reference handling

- `DELETE /api/v1/workspace/media/{media_id}?force=false`:
  - Never deletes when referenced by any live generation output, asset version, media
    reference or collection item unless `force=true` is supplied by an explicit user
    action.
  - Returns `409 Conflict` with a body naming blocking references (counts and ids, no
    paths or secrets) when blocked.
  - With `force=true`, media records are soft-deleted and references are detached:
    media references and collection items are removed, generation output rows are
    kept as tombstoned outputs (`media_id` set to null and `availability: "unavailable"`)
    so generations and lineage remain truthful. Media pinned by an immutable asset
    version stays protected even with `force=true`: the request returns `409` with the
    `asset_versions` blocker, so an existing asset version is never rewritten or
    silently replaced. Archive the asset first only if a new asset without that media
    is intended.
  - Physical bytes are shared content-addressed storage. Bytes are deleted only when no
    non-deleted media record or legacy asset record references the same content hash,
    checked atomically at delete time. Shared media is therefore never accidentally
    removed by deleting one record.
  - Missing-on-disk media can still be deleted; the record is removed.
- `DELETE /api/v1/workspace/generations/{generation_id}` never deletes its media.
- `DELETE /api/v1/workspace/assets/{asset_id}` never deletes its media or versions.
- Project deletion is not changed by this contract. Removing media references to a
  project (or project memberships) never deletes media.

## 8. Restart recovery and migrations

- All records live in SQLite `berry.db` (`PRAGMA user_version` raised to 6 with
  additive, backward-compatible migrations). A data-dir backup can be taken before
  upgrade; every migration is idempotent and preserves existing `projects`, `assets`,
  `runs`, `tasks`, `task_events`, `cache_entries` and `agent_conversations` rows.
- On startup the backend reconciles generated state:
  - unfinished generations (`queued`, `running`) are marked `interrupted` locally; a
    generation that represents uncertain remote work is marked `outcome-unknown` and is
    never auto-resubmitted;
  - output media availability is derived from disk and reported, not invented;
  - legacy `assets` rows are mapped 1:1 to `MediaFile` records through an additive
    `legacy_asset_id` mapping table. The mapping is reversible: legacy endpoints keep
    using `assets` unchanged, while workspace records expose `legacy_asset_id` for
    traceability. No legacy file bytes, layouts or lineage are altered or deleted.
- Media writes are atomic (`fsync` + replace) using the existing content-addressed
  `AssetStore` container; a crash cannot publish a partial file.

## 9. Independence and privacy

- No CowBot account credentials, API keys, bearer tokens or raw authorization headers
  are stored in generation records, parameters or cost records.
- No cloud synchronization, telemetry upload, Omera integration or automatic asset
  promotion is performed by these routes.
- Error bodies report stable `{ "detail": ... }` messages without filesystem paths or
  stored secrets.

## 10. Pagination and errors

- Cursor pagination is opaque. `limit` defaults to 24, maximum 100; out-of-range or
  malformed cursors return 422.
- `404` for missing public records (or soft-deleted records without
  `include_deleted=true`); `409` for deletion blocked by references or invalid
  generation status regressions; `422` for validation (missing foreign keys, invalid
  media, duplicate batch index); `400`/`413` for invalid or oversized media imports.

## 11. Example flow

```powershell
$base = 'http://127.0.0.1:8000'
$token = @{ 'X-Session-Token' = (Get-Content "$env:LOCALAPPDATA\BerryAIStudio\session-token" -Raw) }
$gen = Invoke-RestMethod "$base/api/v1/workspace/generations" -Method Post -Headers $token -ContentType 'application/json' -Body (@{
  action = 'txt2img'; provider = 'fal_ai'; model = 'flux-schnell'; prompt = 'Studio product shot'; status = 'running'
} | ConvertTo-Json)
$media = Invoke-RestMethod "$base/api/v1/workspace/media/import" -Method Post -Headers $token -Form @{ file = Get-Item .\result.png; generation_id = $gen.id }
$asset = Invoke-RestMethod "$base/api/v1/workspace/assets/promote" -Method Post -Headers $token -ContentType 'application/json' -Body (@{
  media_id = $media.media.id; name = 'Hero product'; kind = 'product'
} | ConvertTo-Json)
$ref = Invoke-RestMethod "$base/api/v1/workspace/references" -Method Post -Headers $token -ContentType 'application/json' -Body (@{
  media_id = $media.media.id; context_type = 'canvas'; context_id = 'canvas-1'; target = 'instance-7'
  asset_version_id = $asset.version.id
} | ConvertTo-Json)
```
