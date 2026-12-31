"""Unified local creative workspace store: media, generations, assets, references, collections."""

from __future__ import annotations

from typing import Any

from app.storage.workspace_common import WorkspaceStoreBase
from app.storage.workspace_library import WorkspaceLibraryStoreMixin
from app.storage.workspace_media import WorkspaceMediaGenerationStore


class WorkspaceStore(WorkspaceLibraryStoreMixin, WorkspaceMediaGenerationStore):
    """Single composition point for the local creative data layer."""


workspace_store = WorkspaceStore()
