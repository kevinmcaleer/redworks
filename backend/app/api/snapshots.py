"""Snapshots, publishing and the revision trail, over HTTP.

Everything here is editor tooling: viewers never see the version list or the
history of the working copy — what they see is the published snapshot, served
by the read routes. Snapshot content is immutable by construction: there is no
route that accepts a payload, so a PUT against a snapshot is met with 405 by
the framework itself.
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_owned_map, get_writable_map, require_contributor
from app.database import get_db
from app.models import ProcessMap, Snapshot, User, revision_kinds
from app.schemas import RevisionPage, RevisionRead, SnapshotCreate, SnapshotRead
from app.services import revisions as revisions_service
from app.services import snapshots as snapshots_service

router = APIRouter()


async def _read_models(
    db: AsyncSession, process_map: ProcessMap, snapshots: list[Snapshot]
) -> list[SnapshotRead]:
    author_ids = {s.created_by for s in snapshots if s.created_by}
    authors: dict[uuid.UUID, str] = {}
    if author_ids:
        authors = {
            user.id: user.display_name or user.email
            for user in await db.scalars(select(User).where(User.id.in_(author_ids)))
        }
    return [
        SnapshotRead(
            id=snapshot.id,
            map_id=snapshot.map_id,
            name=snapshot.name,
            version=snapshot.version,
            schema_version=snapshot.schema_version,
            created_by_label=authors.get(snapshot.created_by),
            published=process_map.published_snapshot_id == snapshot.id,
            created_at=snapshot.created_at,
        )
        for snapshot in snapshots
    ]


@router.get("/{map_id}/snapshots", response_model=list[SnapshotRead])
async def list_snapshots(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    _membership=Depends(require_contributor),
) -> list[SnapshotRead]:
    snapshots = await snapshots_service.for_map(db, process_map.id)
    return await _read_models(db, process_map, snapshots)


@router.post(
    "/{map_id}/snapshots",
    response_model=SnapshotRead,
    status_code=status.HTTP_201_CREATED,
)
async def create_snapshot(
    payload: SnapshotCreate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> SnapshotRead:
    snapshot = await snapshots_service.create(db, process_map, payload.name, user)
    await revisions_service.record(
        db,
        process_map.id,
        user,
        revision_kinds.SNAPSHOT_CREATED,
        detail=f"Snapshot '{snapshot.name}' (version {snapshot.version}) taken",
    )
    return (await _read_models(db, process_map, [snapshot]))[0]


async def _snapshot_on_map(
    db: AsyncSession, process_map: ProcessMap, snapshot_id: uuid.UUID
) -> Snapshot:
    snapshot = await db.get(Snapshot, snapshot_id)
    if snapshot is None or snapshot.map_id != process_map.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such snapshot.")
    return snapshot


@router.post("/{map_id}/snapshots/{snapshot_id}/restore", response_model=SnapshotRead)
async def restore_snapshot(
    snapshot_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> SnapshotRead:
    """Replace the working version with this snapshot's content."""
    snapshot = await _snapshot_on_map(db, process_map, snapshot_id)
    try:
        await snapshots_service.restore(db, process_map, snapshot)
    except snapshots_service.SchemaTooNew as refused:
        raise HTTPException(status.HTTP_409_CONFLICT, str(refused)) from refused
    await revisions_service.record(
        db,
        process_map.id,
        user,
        revision_kinds.SNAPSHOT_RESTORED,
        detail=f"Restored snapshot '{snapshot.name}' (version {snapshot.version})",
    )
    return (await _read_models(db, process_map, [snapshot]))[0]


@router.post("/{map_id}/snapshots/{snapshot_id}/publish", response_model=SnapshotRead)
async def publish_snapshot(
    snapshot_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> SnapshotRead:
    """Make this snapshot the version viewers see."""
    snapshot = await _snapshot_on_map(db, process_map, snapshot_id)
    await snapshots_service.publish(db, process_map, snapshot)
    await revisions_service.record(
        db,
        process_map.id,
        user,
        revision_kinds.SNAPSHOT_PUBLISHED,
        detail=f"Published '{snapshot.name}' (version {snapshot.version})",
    )
    return (await _read_models(db, process_map, [snapshot]))[0]


@router.post("/{map_id}/snapshots/unpublish", status_code=status.HTTP_204_NO_CONTENT)
async def unpublish_map(
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    """Take the blueprint out of viewers' sight entirely."""
    await snapshots_service.unpublish(db, process_map)
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.SNAPSHOT_UNPUBLISHED,
        detail="Unpublished — viewers no longer see this blueprint",
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/{map_id}/snapshots/{snapshot_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_snapshot(
    snapshot_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    snapshot = await _snapshot_on_map(db, process_map, snapshot_id)
    try:
        await snapshots_service.remove(db, process_map, snapshot)
    except snapshots_service.SnapshotProtected as refused:
        raise HTTPException(status.HTTP_409_CONFLICT, str(refused)) from refused
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.SNAPSHOT_DELETED,
        detail=f"Deleted snapshot '{snapshot.name}' (version {snapshot.version})",
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------------ history


@router.get("/{map_id}/revisions", response_model=RevisionPage)
async def list_revisions(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    _membership=Depends(require_contributor),
) -> RevisionPage:
    """The working copy's history — who changed what, newest first.

    Contributors and up: the history of work-in-progress is itself
    work-in-progress, which viewers never see.
    """
    events, total = await revisions_service.for_map(
        db, process_map.id, limit=limit, offset=offset
    )
    return RevisionPage(
        events=[
            RevisionRead(
                id=event.id,
                actor_label=event.actor_label,
                change_type=event.change_type,
                target_kind=event.target_kind,
                target_id=event.target_id,
                target_label=event.target_label,
                detail=event.detail,
                created_at=event.created_at,
            )
            for event in events
        ],
        total=total,
    )
