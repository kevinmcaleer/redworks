"""The landscape: areas, the processes in them, and the hand-overs between."""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    get_current_user,
    get_membership,
    get_owned_map,
    get_writable_map,
)
from app.database import get_db
from app.models import ProcessLink, ProcessMap, User, revision_kinds
from app.models.membership import OrganizationMember
from app.schemas.landscape import (
    AreaCreate,
    AreaOrder,
    AreaRead,
    LandscapeProcessRead,
    LandscapeRead,
    MapBelowCreate,
    ProcessLinkCreate,
    ProcessLinkRead,
    ProcessLinkUpdate,
)
from app.schemas.process_map import ProcessMapRead
from app.services import landscape as landscape_service
from app.services import revisions as revisions_service
from app.services import spaces as spaces_service

router = APIRouter()
links_router = APIRouter()


def _area(access: spaces_service.SpaceAccess, space) -> AreaRead:
    return AreaRead(
        id=space.id,
        parent_id=space.parent_space_id,
        name=space.name,
        can_add=access.can_blueprint(space.id) and access.can_edit_space(space.id),
        can_manage=access.can_manage(space.id),
    )


def _link(link: ProcessLink) -> ProcessLinkRead:
    return ProcessLinkRead(
        id=link.id, from_map_id=link.from_map_id, to_map_id=link.to_map_id, what=link.what
    )


@router.get("", response_model=LandscapeRead)
async def get_landscape(
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> LandscapeRead:
    """Everything the caller may see, in one read."""
    found = await landscape_service.read(db, membership)
    shown = {row.id for row in found.processes}

    def process(row: ProcessMap) -> LandscapeProcessRead:
        sums = found.overviews.get(row.id) if found.overviews is not None else None
        return LandscapeProcessRead(
            id=row.id,
            name=row.name,
            area_id=row.space_id,
            parent_map_id=row.parent_map_id if row.parent_map_id in shown else None,
            steps=sums.steps if sums else None,
            roles=found.role_counts.get(row.id, 0) if sums else None,
            pain_points=sums.pain_points if sums else None,
            systems=sums.systems if sums else [],
        )

    return LandscapeRead(
        organization_name=found.organization_name,
        can_add=found.can_add,
        areas=[_area(found.access, area) for area in found.areas],
        processes=[process(row) for row in found.processes],
        links=[_link(link) for link in found.links],
    )


def _check_parent(
    access: spaces_service.SpaceAccess, parent_id: uuid.UUID | None
) -> None:
    if parent_id is not None and (
        parent_id not in access.spaces or not access.can_view(parent_id)
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such area.")


@router.post("/areas", response_model=AreaRead, status_code=status.HTTP_201_CREATED)
async def create_area(
    payload: AreaCreate,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> AreaRead:
    access = await spaces_service.access_for(db, membership)
    _check_parent(access, payload.parent_id)
    try:
        space = await landscape_service.create_area(
            db, access, name=payload.name, parent_id=payload.parent_id
        )
    except spaces_service.SpaceRefused as refusal:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(refusal)) from refusal
    return _area(await spaces_service.access_for(db, membership), space)


@router.put("/areas/order", status_code=status.HTTP_204_NO_CONTENT)
async def order_areas(
    payload: AreaOrder,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> Response:
    """Put the areas in one place in a new order."""
    access = await spaces_service.access_for(db, membership)
    _check_parent(access, payload.parent_id)
    try:
        await landscape_service.order_areas(
            db, access, parent_id=payload.parent_id, area_ids=payload.area_ids
        )
    except spaces_service.SpaceRefused as refusal:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(refusal)) from refusal
    except landscape_service.OrderOutOfDate as stale:
        raise HTTPException(status.HTTP_409_CONFLICT, str(stale)) from stale
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@links_router.post(
    "/{map_id}/links",
    response_model=ProcessLinkRead,
    status_code=status.HTTP_201_CREATED,
)
async def add_link(
    payload: ProcessLinkCreate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> ProcessLinkRead:
    """Say that this process hands over to another, or picks up from it.

    Said once, from either end. The other process needs only to be one the
    caller can see: a hand-over is a statement about this process, and the
    other one shows it without being changed.
    """
    other = await get_owned_map(payload.other_map_id, db, membership)
    source, target = (
        (process_map, other) if payload.direction == "out" else (other, process_map)
    )
    try:
        link = await landscape_service.add_link(
            db, source=source, target=target, what=payload.what
        )
    except landscape_service.LinkRefused as refusal:
        raise HTTPException(status.HTTP_409_CONFLICT, str(refusal)) from refusal
    return _link(link)


async def _link_or_404(
    db: AsyncSession, process_map: ProcessMap, link_id: uuid.UUID
) -> ProcessLink:
    link = await landscape_service.link_of(db, process_map, link_id)
    if link is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such link.")
    return link


@links_router.put("/{map_id}/links/{link_id}", response_model=ProcessLinkRead)
async def update_link(
    link_id: uuid.UUID,
    payload: ProcessLinkUpdate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> ProcessLinkRead:
    link = await _link_or_404(db, process_map, link_id)
    link.what = (payload.what or "").strip() or None
    await db.flush()
    return _link(link)


@links_router.delete(
    "/{map_id}/links/{link_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def remove_link(
    link_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Response:
    await db.delete(await _link_or_404(db, process_map, link_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@links_router.post(
    "/{map_id}/below",
    response_model=ProcessMapRead,
    status_code=status.HTTP_201_CREATED,
)
async def create_below(
    payload: MapBelowCreate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ProcessMap:
    """Start the level below one step: a process of its own, named after it.

    The step is pointed at it by the save that follows, so that undoing the
    step's change and this are not two things to keep in step.
    """
    child = await landscape_service.create_below(
        db, process_map, name=payload.name, created_by=user.id
    )
    await revisions_service.record(
        db, child.id, user, revision_kinds.MAP_CREATED,
        detail=f"Created '{child.name}' below '{process_map.name}'",
    )
    await db.refresh(child)
    return child
