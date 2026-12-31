"""Local creative workspace API: media, generations, assets, versions, references, collections."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, File, Form, Query, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.routing import APIRoute
from starlette.requests import Request

from app.core.media_validator import MEDIA_SECURITY_HEADERS, sanitize_filename
from app.core.workers import run_blocking
from app.schemas.workspace import (
    AssetPage,
    AssetPromoteRequest,
    AssetUpdate,
    AssetVersion,
    AssetVersionCreate,
    AssetWithVersion,
    Collection,
    CollectionCreate,
    CollectionItem,
    CollectionItemCreate,
    CollectionPage,
    CollectionUpdate,
    DeletionResult,
    Generation,
    GenerationCreate,
    GenerationOutput,
    GenerationOutputCreate,
    GenerationPage,
    GenerationUpdate,
    MediaFile,
    MediaPage,
    MediaReference,
    MediaReferenceCreate,
    MediaReferencePage,
    MediaReferenceUpdate,
)
from app.storage.workspace_common import DeletionBlocked, WorkspaceError, WorkspaceNotFound
from app.storage.workspace_store import workspace_store

class _SanitizedWorkspaceRoute(APIRoute):
    """Validation responses never echo request input, which may include uploaded data."""

    def get_route_handler(self):
        original = super().get_route_handler()

        async def handler(request: Request) -> Any:
            try:
                return await original(request)
            except RequestValidationError as error:
                sanitized = [
                    {"type": item.get("type"), "loc": item.get("loc"), "msg": item.get("msg")}
                    for item in error.errors()
                ]
                return JSONResponse(status_code=422, content={"detail": sanitized})

        return handler


router = APIRouter(
    prefix="/api/v1/workspace",
    tags=["Local creative workspace"],
    route_class=_SanitizedWorkspaceRoute,
)


def _store() -> Any:
    return workspace_store


def _error_response(error: WorkspaceError) -> JSONResponse:
    content: dict[str, Any] = {"detail": str(error)}
    if isinstance(error, DeletionBlocked):
        content["blockers"] = error.blockers
    return JSONResponse(status_code=error.status_code, content=content)


@router.get("/media", response_model=MediaPage)
async def list_media(
    media_type: str | None = None,
    project_id: str | None = None,
    generation_id: str | None = None,
    source: str | None = None,
    available: bool | None = None,
    search: str | None = None,
    cursor: str | None = None,
    limit: int = Query(default=24),
) -> Any:
    try:
        return await _store().list_media(
            media_type=media_type, project_id=project_id, generation_id=generation_id,
            source=source, available=available, search=search, cursor=cursor, limit=limit,
        )
    except WorkspaceError as error:
        return _error_response(error)


@router.post("/media/import", response_model=MediaFile, status_code=201)
async def import_media(
    file: UploadFile = File(...),
    project_id: str | None = Form(default=None),
    generation_id: str | None = Form(default=None),
) -> Any:
    try:
        data = await file.read()
        return await _store().import_media_upload(
            data, file.filename, project_id=project_id, generation_id=generation_id,
        )
    except WorkspaceError as error:
        return _error_response(error)


@router.get("/media/{media_id}", response_model=MediaFile)
async def get_media(media_id: str, include_deleted: bool = False) -> Any:
    try:
        return await _store().get_media(media_id, include_deleted=include_deleted)
    except WorkspaceError as error:
        return _error_response(error)


async def _binary_response(media_id: str, *, disposition: str, variant: str | None) -> Any:
    if variant not in (None, "original", "thumbnail"):
        return JSONResponse(status_code=422, content={"detail": "Unsupported media variant"})
    try:
        media, path = await _store().get_media_absolute_path(media_id)
    except WorkspaceError as error:
        return _error_response(error)
    if disposition == "inline":
        allowed = {"image/png", "image/jpeg", "image/webp", "image/gif", "video/mp4", "video/webm"}
        if media.mime_type not in allowed:
            return JSONResponse(status_code=415, content={"detail": "Preview is not available for this media type"})
    safe_name = sanitize_filename(media.filename, media.extension or ".bin")
    headers = dict(MEDIA_SECURITY_HEADERS)
    headers["Accept-Ranges"] = "bytes"
    return FileResponse(
        path,
        media_type=media.mime_type or "application/octet-stream",
        filename=safe_name,
        content_disposition_type=disposition,
        headers=headers,
    )


@router.get("/media/{media_id}/preview")
async def preview_media(media_id: str, variant: str | None = None) -> Any:
    return await _binary_response(media_id, disposition="inline", variant=variant)


@router.get("/media/{media_id}/download")
async def download_media(media_id: str, variant: str | None = None) -> Any:
    return await _binary_response(media_id, disposition="attachment", variant=variant)


@router.delete("/media/{media_id}", response_model=DeletionResult)
async def delete_media(media_id: str, force: bool = False) -> Any:
    try:
        return await _store().delete_media(media_id, force=force)
    except WorkspaceError as error:
        return _error_response(error)


@router.post("/generations", response_model=Generation, status_code=201)
async def create_generation(payload: GenerationCreate) -> Any:
    try:
        return await _store().create_generation(payload)
    except WorkspaceError as error:
        return _error_response(error)


@router.get("/generations", response_model=GenerationPage)
async def list_generations(
    project_id: str | None = None,
    status: str | None = None,
    model: str | None = None,
    provider: str | None = None,
    parent_id: str | None = None,
    include_deleted: bool = False,
    cursor: str | None = None,
    limit: int = Query(default=24),
) -> Any:
    try:
        return await _store().list_generations(
            project_id=project_id, status=status, model=model, provider=provider,
            parent_id=parent_id, include_deleted=include_deleted, cursor=cursor, limit=limit,
        )
    except WorkspaceError as error:
        return _error_response(error)


@router.get("/generations/{generation_id}", response_model=Generation)
async def get_generation(generation_id: str, include_deleted: bool = False) -> Any:
    try:
        return await _store().get_generation(generation_id, include_deleted=include_deleted)
    except WorkspaceError as error:
        return _error_response(error)


@router.patch("/generations/{generation_id}", response_model=Generation)
async def update_generation(generation_id: str, payload: GenerationUpdate) -> Any:
    try:
        return await _store().update_generation(generation_id, payload)
    except WorkspaceError as error:
        return _error_response(error)


@router.post("/generations/{generation_id}/outputs", response_model=GenerationOutput, status_code=201)
async def add_generation_output(generation_id: str, payload: GenerationOutputCreate) -> Any:
    try:
        return await _store().add_generation_output(generation_id, payload)
    except WorkspaceError as error:
        return _error_response(error)


@router.delete("/generations/{generation_id}", response_model=Generation)
async def delete_generation(generation_id: str) -> Any:
    try:
        return await _store().soft_delete_generation(generation_id)
    except WorkspaceError as error:
        return _error_response(error)


@router.post("/assets/promote", response_model=AssetWithVersion, status_code=201)
async def promote_media(payload: AssetPromoteRequest) -> Any:
    try:
        return await _store().promote_media(payload)
    except WorkspaceError as error:
        return _error_response(error)


@router.get("/assets", response_model=AssetPage)
async def list_assets(
    kind: str | None = None,
    project_id: str | None = None,
    search: str | None = None,
    cursor: str | None = None,
    limit: int = Query(default=24),
) -> Any:
    try:
        return await _store().list_assets(
            kind=kind, project_id=project_id, search=search, cursor=cursor, limit=limit,
        )
    except WorkspaceError as error:
        return _error_response(error)


@router.get("/assets/{asset_id}", response_model=Any)
async def get_asset(asset_id: str, include_deleted: bool = False) -> Any:
    try:
        return await _store().get_asset(asset_id, include_deleted=include_deleted)
    except WorkspaceError as error:
        return _error_response(error)


@router.patch("/assets/{asset_id}", response_model=Any)
async def update_asset(asset_id: str, payload: AssetUpdate) -> Any:
    try:
        return await _store().update_asset(asset_id, payload)
    except WorkspaceError as error:
        return _error_response(error)


@router.delete("/assets/{asset_id}", response_model=Any)
async def delete_asset(asset_id: str) -> Any:
    try:
        return await _store().archive_asset(asset_id)
    except WorkspaceError as error:
        return _error_response(error)


@router.post("/assets/{asset_id}/versions", response_model=AssetVersion, status_code=201)
async def create_asset_version(asset_id: str, payload: AssetVersionCreate) -> Any:
    try:
        return await _store().create_asset_version(asset_id, payload)
    except WorkspaceError as error:
        return _error_response(error)


@router.get("/assets/{asset_id}/versions/{version_number}", response_model=AssetVersion)
async def get_asset_version(asset_id: str, version_number: int, include_deleted: bool = False) -> Any:
    try:
        return await _store().get_asset_version(asset_id, version_number, include_deleted=include_deleted)
    except WorkspaceError as error:
        return _error_response(error)


@router.post("/references", response_model=MediaReference, status_code=201)
async def create_reference(payload: MediaReferenceCreate) -> Any:
    try:
        return await _store().create_reference(payload)
    except WorkspaceError as error:
        return _error_response(error)


@router.get("/references", response_model=MediaReferencePage)
async def list_references(
    media_id: str | None = None,
    asset_id: str | None = None,
    asset_version_id: str | None = None,
    context_type: str | None = None,
    context_id: str | None = None,
    cursor: str | None = None,
    limit: int = Query(default=24),
) -> Any:
    try:
        return await _store().list_references(
            media_id=media_id, asset_id=asset_id, asset_version_id=asset_version_id,
            context_type=context_type, context_id=context_id, cursor=cursor, limit=limit,
        )
    except WorkspaceError as error:
        return _error_response(error)


@router.patch("/references/{reference_id}", response_model=MediaReference)
async def update_reference(reference_id: str, payload: MediaReferenceUpdate) -> Any:
    try:
        return await _store().update_reference(reference_id, payload)
    except WorkspaceError as error:
        return _error_response(error)


@router.delete("/references/{reference_id}")
async def delete_reference(reference_id: str) -> Any:
    try:
        return await _store().delete_reference(reference_id)
    except WorkspaceError as error:
        return _error_response(error)


@router.post("/collections", response_model=Collection, status_code=201)
async def create_collection(payload: CollectionCreate) -> Any:
    try:
        return await _store().create_collection(payload)
    except WorkspaceError as error:
        return _error_response(error)


@router.get("/collections", response_model=CollectionPage)
async def list_collections(
    project_id: str | None = None,
    cursor: str | None = None,
    limit: int = Query(default=24),
) -> Any:
    try:
        return await _store().list_collections(project_id=project_id, cursor=cursor, limit=limit)
    except WorkspaceError as error:
        return _error_response(error)


@router.get("/collections/{collection_id}", response_model=Collection)
async def get_collection(collection_id: str) -> Any:
    try:
        return await _store().get_collection(collection_id)
    except WorkspaceError as error:
        return _error_response(error)


@router.patch("/collections/{collection_id}", response_model=Collection)
async def update_collection(collection_id: str, payload: CollectionUpdate) -> Any:
    try:
        return await _store().update_collection(collection_id, payload)
    except WorkspaceError as error:
        return _error_response(error)


@router.delete("/collections/{collection_id}")
async def delete_collection(collection_id: str) -> Any:
    try:
        return await _store().delete_collection(collection_id)
    except WorkspaceError as error:
        return _error_response(error)


@router.post("/collections/{collection_id}/items", response_model=CollectionItem, status_code=201)
async def add_collection_item(collection_id: str, payload: CollectionItemCreate) -> Any:
    try:
        return await _store().add_collection_item(collection_id, payload)
    except WorkspaceError as error:
        return _error_response(error)


@router.delete("/collections/{collection_id}/items/{item_id}")
async def remove_collection_item(collection_id: str, item_id: str) -> Any:
    try:
        return await _store().remove_collection_item(collection_id, item_id)
    except WorkspaceError as error:
        return _error_response(error)
