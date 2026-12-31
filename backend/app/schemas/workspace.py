"""Versioned Pydantic v2 schemas for the unified local creative workspace.

No record in this module accepts or stores API keys, account credentials or raw
authorization headers. Credential-like keys in free-form parameters are removed
before persistence.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MediaType = Literal["image", "video", "audio", "text", "json", "other"]
MediaSource = Literal["generated", "imported", "legacy_import", "external"]
AssetKind = Literal["character", "product", "scene", "style", "other"]
ReferenceContext = Literal["project", "chat", "canvas", "work", "generation", "asset_version", "collection"]
GenerationStatus = Literal[
    "queued",
    "running",
    "succeeded",
    "failed",
    "cancelled",
    "interrupted",
    "outcome-unknown",
]
CollectionItemType = Literal["media", "asset"]

TERMINAL_GENERATION_STATUSES = {"succeeded", "failed", "cancelled", "interrupted", "outcome-unknown"}
_ALLOWED_MEDIA_TYPES = {"image", "video", "audio", "text", "json", "other"}


def normalize_media_type(value: str | None) -> str:
    """Map legacy free-form media types onto the five-type-compatible set."""
    raw = (value or "").strip().lower()
    if raw in _ALLOWED_MEDIA_TYPES:
        return raw
    for prefix in ("image", "video", "audio", "text", "json"):
        if raw.startswith(prefix):
            return prefix
    return "other"
_SECRET_KEY_PATTERN = re.compile(
    r"(api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|bearer|authorization|"
    r"password|passwd|secret|cookie|credential|private[_-]?key|session[_-]?token|(^|[_-])token($|[_-]))",
    re.IGNORECASE,
)
_SECRET_VALUE_PATTERN = re.compile(r"^(bearer\s+\S+|sk-[A-Za-z0-9_\-]{12,})$", re.IGNORECASE)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def sanitize_parameters(value: Any) -> Any:
    """Recursively remove credential-like keys and obvious raw token values."""
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for key, item in value.items():
            text_key = str(key)
            if _SECRET_KEY_PATTERN.search(text_key):
                continue
            cleaned[text_key] = sanitize_parameters(item)
        return cleaned
    if isinstance(value, list):
        return [sanitize_parameters(item) for item in value]
    if isinstance(value, str):
        if _SECRET_VALUE_PATTERN.match(value.strip()):
            return "[redacted]"
        return value
    return value


class WorkspaceModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)


class MediaFile(WorkspaceModel):
    id: str
    legacy_asset_id: str | None = None
    content_hash: str
    filename: str
    file_path: str
    media_type: MediaType
    mime_type: str | None = None
    extension: str | None = None
    is_animated: bool = False
    codec: str | None = None
    byte_size: int = 0
    width: int | None = None
    height: int | None = None
    source: MediaSource = "imported"
    origin: dict[str, Any] = Field(default_factory=dict)
    project_id: str | None = None
    generation_id: str | None = None
    created_at: str
    updated_at: str
    deleted_at: str | None = None
    available: bool = True
    preview_url: str | None = None
    download_url: str | None = None


class MediaPage(WorkspaceModel):
    items: list[MediaFile] = Field(default_factory=list)
    next_cursor: str | None = None


class GenerationCreate(WorkspaceModel):
    project_id: str | None = None
    action: str = Field(min_length=1, max_length=64)
    provider: str = Field(min_length=1, max_length=128)
    model: str = Field(min_length=1, max_length=256)
    prompt: str = ""
    negative_prompt: str | None = None
    parameters: dict[str, Any] = Field(default_factory=dict)
    status: GenerationStatus = "queued"
    source_media_ids: list[str] = Field(default_factory=list, max_length=64)
    parent_generation_id: str | None = None

    @field_validator("parameters")
    @classmethod
    def _sanitize_parameters(cls, value: dict[str, Any]) -> dict[str, Any]:
        return sanitize_parameters(value)


class CostRecordInput(WorkspaceModel):
    provider: str | None = None
    model: str | None = None
    amount: str | None = None
    currency: str | None = None
    unit: str | None = None
    note: str | None = None


class GenerationUpdate(WorkspaceModel):
    status: GenerationStatus | None = None
    started_at: str | None = None
    finished_at: str | None = None
    duration_ms: int | None = Field(default=None, ge=0)
    error_summary: str | None = Field(default=None, max_length=2000)
    cost_records: list[CostRecordInput] | None = None


class CostRecord(WorkspaceModel):
    id: str
    generation_id: str
    provider: str | None = None
    model: str | None = None
    amount: str | None = None
    currency: str | None = None
    unit: str | None = None
    note: str | None = None
    created_at: str


class GenerationOutputCreate(WorkspaceModel):
    media_id: str = Field(min_length=1, max_length=128)
    batch_index: int | None = Field(default=None, ge=0)
    label: str | None = Field(default=None, max_length=256)


class GenerationOutput(WorkspaceModel):
    id: str
    generation_id: str
    media_id: str | None
    batch_index: int
    label: str | None = None
    availability: Literal["available", "unavailable"] = "available"
    created_at: str
    media: MediaFile | None = None


class Generation(WorkspaceModel):
    id: str
    project_id: str | None = None
    legacy_task_id: str | None = None
    action: str
    provider: str
    model: str
    prompt: str = ""
    negative_prompt: str | None = None
    parameters: dict[str, Any] = Field(default_factory=dict)
    status: GenerationStatus = "queued"
    parent_generation_id: str | None = None
    started_at: str | None = None
    finished_at: str | None = None
    duration_ms: int | None = None
    error_summary: str | None = None
    created_at: str
    updated_at: str
    deleted_at: str | None = None
    source_media_ids: list[str] = Field(default_factory=list)
    outputs: list[GenerationOutput] = Field(default_factory=list)
    cost_records: list[CostRecord] = Field(default_factory=list)


class GenerationSummary(WorkspaceModel):
    id: str
    project_id: str | None = None
    action: str
    provider: str
    model: str
    prompt_excerpt: str
    status: GenerationStatus
    parent_generation_id: str | None = None
    output_count: int = 0
    created_at: str
    updated_at: str
    deleted_at: str | None = None


class GenerationPage(WorkspaceModel):
    items: list[GenerationSummary] = Field(default_factory=list)
    next_cursor: str | None = None


class AssetPromoteRequest(WorkspaceModel):
    media_id: str = Field(min_length=1, max_length=128)
    name: str = Field(min_length=1, max_length=256)
    kind: AssetKind = "other"
    description: str | None = Field(default=None, max_length=4000)
    constraints: dict[str, Any] = Field(default_factory=dict)
    source_generation_id: str | None = None
    label: str | None = Field(default=None, max_length=256)


class AssetVersionCreate(WorkspaceModel):
    media_ids: list[str] = Field(min_length=1, max_length=64)
    source_generation_ids: list[str] = Field(default_factory=list, max_length=64)
    label: str | None = Field(default=None, max_length=256)
    description: str | None = Field(default=None, max_length=4000)
    constraints: dict[str, Any] = Field(default_factory=dict)


class AssetUpdate(WorkspaceModel):
    name: str | None = Field(default=None, min_length=1, max_length=256)
    kind: AssetKind | None = None
    description: str | None = Field(default=None, max_length=4000)
    constraints: dict[str, Any] | None = None


class AssetVersion(WorkspaceModel):
    id: str
    asset_id: str
    version_number: int
    label: str | None = None
    description: str | None = None
    constraints: dict[str, Any] = Field(default_factory=dict)
    source_generation_ids: list[str] = Field(default_factory=list)
    media_ids: list[str] = Field(default_factory=list)
    media: list[MediaFile] = Field(default_factory=list)
    created_at: str


class Asset(WorkspaceModel):
    id: str
    name: str
    kind: AssetKind = "other"
    description: str | None = None
    constraints: dict[str, Any] = Field(default_factory=dict)
    project_id: str | None = None
    current_version_number: int = 0
    current_version_id: str | None = None
    versions: list[AssetVersion] = Field(default_factory=list)
    created_at: str
    updated_at: str
    deleted_at: str | None = None


class AssetSummary(WorkspaceModel):
    id: str
    name: str
    kind: AssetKind = "other"
    description: str | None = None
    project_id: str | None = None
    current_version_number: int = 0
    current_version_id: str | None = None
    preview_media_id: str | None = None
    version_count: int = 0
    reference_count: int = 0
    created_at: str
    updated_at: str


class AssetPage(WorkspaceModel):
    items: list[AssetSummary] = Field(default_factory=list)
    next_cursor: str | None = None


class AssetWithVersion(WorkspaceModel):
    asset: Asset
    version: AssetVersion


class MediaReferenceCreate(WorkspaceModel):
    media_id: str = Field(min_length=1, max_length=128)
    context_type: ReferenceContext
    context_id: str | None = Field(default=None, max_length=256)
    target: str | None = Field(default=None, max_length=512)
    asset_version_id: str | None = Field(default=None, max_length=128)


class MediaReferenceUpdate(WorkspaceModel):
    context_id: str | None = Field(default=None, max_length=256)
    target: str | None = Field(default=None, max_length=512)


class MediaReference(WorkspaceModel):
    id: str
    media_id: str
    context_type: ReferenceContext
    context_id: str | None = None
    target: str | None = None
    asset_version_id: str | None = None
    created_at: str
    updated_at: str


class MediaReferencePage(WorkspaceModel):
    items: list[MediaReference] = Field(default_factory=list)
    next_cursor: str | None = None


class CollectionCreate(WorkspaceModel):
    name: str = Field(min_length=1, max_length=256)
    description: str | None = Field(default=None, max_length=4000)
    project_id: str | None = None


class CollectionUpdate(WorkspaceModel):
    name: str | None = Field(default=None, min_length=1, max_length=256)
    description: str | None = Field(default=None, max_length=4000)


class CollectionItemCreate(WorkspaceModel):
    item_type: CollectionItemType
    item_id: str = Field(min_length=1, max_length=128)
    position: int | None = Field(default=None, ge=0)


class CollectionItem(WorkspaceModel):
    id: str
    collection_id: str
    item_type: CollectionItemType
    item_id: str
    position: int
    created_at: str


class Collection(WorkspaceModel):
    id: str
    name: str
    description: str | None = None
    project_id: str | None = None
    items: list[CollectionItem] = Field(default_factory=list)
    created_at: str
    updated_at: str


class CollectionSummary(WorkspaceModel):
    id: str
    name: str
    description: str | None = None
    project_id: str | None = None
    item_count: int = 0
    created_at: str
    updated_at: str


class CollectionPage(WorkspaceModel):
    items: list[CollectionSummary] = Field(default_factory=list)
    next_cursor: str | None = None


class DeletionBlocker(WorkspaceModel):
    kind: str
    count: int
    ids: list[str] = Field(default_factory=list)


class DeletionResult(WorkspaceModel):
    deleted: bool
    id: str
    detached_references: int = 0
    detached_collection_items: int = 0
    tombstoned_outputs: int = 0
    physical_bytes_removed: bool = False
