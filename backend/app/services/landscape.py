"""Every area and process of an organisation, and what passes between them.

One read feeds the maps of the upper levels, the tree beside them, the
breadcrumb over a process and the list a hand-over is picked from. Those maps
are drawn by the page from this and nothing else: an area's map is its
children, and its arrows are the hand-overs of the processes inside them.
"""
import uuid
from dataclasses import dataclass

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Node,
    Organization,
    ProcessLink,
    ProcessMap,
    Space,
    node_kinds,
    roles,
)
from app.models.membership import OrganizationMember
from app.services import overview as overview_service
from app.services import spaces as spaces_service
from app.services.bpmn_diagram import Handover

PROCESS = "process"


class LinkRefused(Exception):
    """This hand-over cannot be made."""


class OrderOutOfDate(Exception):
    """The order names other areas than the ones that are there."""


@dataclass
class Landscape:
    organization_name: str
    can_add: bool
    areas: list[Space]
    access: spaces_service.SpaceAccess
    processes: list[ProcessMap]
    overviews: dict[uuid.UUID, overview_service.Overview] | None
    role_counts: dict[uuid.UUID, int]
    links: list[ProcessLink]


def placeable(process_map: ProcessMap, area_ids: set[uuid.UUID]) -> bool:
    """Whether a map is a block somewhere on the landscape.

    Decisions are not processes, and a future state is the other half of the
    process it proposes to replace rather than a second one beside it. A map
    filed in an area that is archived, or hidden, goes with its area.
    """
    return (
        process_map.artifact_type == PROCESS
        and process_map.current_state_id is None
        and (process_map.space_id is None or process_map.space_id in area_ids)
    )


def open_areas(access: spaces_service.SpaceAccess) -> list[Space]:
    """The areas the caller may see, leaving out archived ones and what is in them."""
    kept: dict[uuid.UUID, bool] = {}

    def is_open(space: Space) -> bool:
        if space.id not in kept:
            parent = access.spaces.get(space.parent_space_id)
            kept[space.id] = (
                not space.archived
                and access.can_view(space.id)
                and (space.parent_space_id is None or (parent is not None and is_open(parent)))
            )
        return kept[space.id]

    return spaces_service.in_order(
        space for space in access.spaces.values() if is_open(space)
    )


async def _role_counts(db: AsyncSession, map_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    role = func.nullif(func.trim(func.coalesce(Node.participant, "")), "")
    rows = await db.execute(
        select(Node.map_id, func.count(func.distinct(role)))
        .where(Node.map_id.in_(map_ids), Node.kind == node_kinds.ACTIVITY)
        .group_by(Node.map_id)
    )
    return {map_id: count for map_id, count in rows}


async def _processes(
    db: AsyncSession, membership: OrganizationMember, area_ids: set[uuid.UUID]
) -> list[ProcessMap]:
    visible = await spaces_service.visible_maps(db, membership)
    return sorted(
        (row for row in visible if placeable(row, area_ids)),
        key=lambda row: row.created_at,
    )


async def processes(
    db: AsyncSession, membership: OrganizationMember
) -> list[ProcessMap]:
    """The processes on the caller's landscape, oldest first."""
    access = await spaces_service.access_for(db, membership)
    return await _processes(db, membership, {area.id for area in open_areas(access)})


async def read(db: AsyncSession, membership: OrganizationMember) -> Landscape:
    access = await spaces_service.access_for(db, membership)
    areas = open_areas(access)
    area_ids = {area.id for area in areas}

    processes = await _processes(db, membership, area_ids)
    map_ids = [row.id for row in processes]

    # A viewer reads what is published, and these sums are of the working copy.
    sums = membership.role != roles.VIEWER and bool(map_ids)
    links: list[ProcessLink] = []
    if map_ids:
        links = list(
            await db.scalars(
                select(ProcessLink)
                .where(
                    ProcessLink.from_map_id.in_(map_ids),
                    ProcessLink.to_map_id.in_(map_ids),
                )
                .order_by(ProcessLink.created_at, ProcessLink.id)
            )
        )
    organization = await db.get(Organization, membership.organization_id)
    return Landscape(
        organization_name=organization.name if organization else "",
        can_add=membership.allows(roles.EDITOR),
        areas=areas,
        access=access,
        processes=processes,
        overviews=await overview_service.read(db, map_ids) if sums else None,
        role_counts=await _role_counts(db, map_ids) if sums else {},
        links=links,
    )


async def create_area(
    db: AsyncSession,
    access: spaces_service.SpaceAccess,
    *,
    name: str,
    parent_id: uuid.UUID | None,
) -> Space:
    """A new area, open to everyone who can see the one it is in.

    An area is a space without participants of its own. The Library can still
    narrow who sees it; until somebody does, mapping the organisation should
    not mean deciding who may look at each part of it.
    """
    if parent_id is not None:
        if not access.can_edit_space(parent_id):
            raise spaces_service.SpaceRefused("You cannot add areas here.")
    elif not access.membership.allows(roles.EDITOR):
        raise spaces_service.SpaceRefused("Only an editor can add an area.")

    space = Space(
        organization_id=access.membership.organization_id,
        parent_space_id=parent_id,
        name=name.strip(),
        position=spaces_service.last_position(access, parent_id),
    )
    db.add(space)
    await db.flush()
    return space


async def order_areas(
    db: AsyncSession,
    access: spaces_service.SpaceAccess,
    *,
    parent_id: uuid.UUID | None,
    area_ids: list[uuid.UUID],
) -> None:
    """Put the areas in one place in the order given, for everybody."""
    shown = [
        area.id for area in open_areas(access) if area.parent_space_id == parent_id
    ]
    if sorted(shown) != sorted(area_ids):
        raise OrderOutOfDate(
            "The areas here have changed since you opened this page. "
            "Reload it and try again."
        )
    await spaces_service.reorder(db, access, parent_id, area_ids)


async def add_link(
    db: AsyncSession,
    *,
    source: ProcessMap,
    target: ProcessMap,
    what: str | None,
) -> ProcessLink:
    """Record that ``source`` hands over to ``target``."""
    if source.id == target.id:
        raise LinkRefused("A process cannot hand over to itself.")
    if source.artifact_type != PROCESS or target.artifact_type != PROCESS:
        raise LinkRefused("Only processes hand over to each other.")
    existing = await db.scalar(
        select(ProcessLink).where(
            ProcessLink.from_map_id == source.id, ProcessLink.to_map_id == target.id
        )
    )
    if existing is not None:
        raise LinkRefused(f"{source.name} already hands over to {target.name}.")

    link = ProcessLink(
        organization_id=source.organization_id,
        from_map_id=source.id,
        to_map_id=target.id,
        what=(what or "").strip() or None,
    )
    db.add(link)
    await db.flush()
    return link


async def link_of(
    db: AsyncSession, process_map: ProcessMap, link_id: uuid.UUID
) -> ProcessLink | None:
    """A hand-over by id, as long as this process is one end of it."""
    return await db.scalar(
        select(ProcessLink).where(
            ProcessLink.id == link_id,
            or_(
                ProcessLink.from_map_id == process_map.id,
                ProcessLink.to_map_id == process_map.id,
            ),
        )
    )


async def handovers_of(
    db: AsyncSession, membership: OrganizationMember, map_id: uuid.UUID
) -> list[Handover]:
    """Both ends of every link of one process, leaving out what is not theirs to see."""
    names = {
        row.id: row.name for row in await spaces_service.visible_maps(db, membership)
    }
    links = await db.scalars(
        select(ProcessLink)
        .where(or_(ProcessLink.from_map_id == map_id, ProcessLink.to_map_id == map_id))
        .order_by(ProcessLink.created_at, ProcessLink.id)
    )
    found = []
    for link in links:
        incoming = link.to_map_id == map_id
        other = link.from_map_id if incoming else link.to_map_id
        if other in names:
            found.append(Handover(other, names[other], link.what, incoming))
    return found


async def free_name(db: AsyncSession, organization_id: uuid.UUID, base: str) -> str:
    """The name itself if nobody has it, else the first of "X 2", "X 3"… free."""
    taken = set(
        await db.scalars(
            select(ProcessMap.name).where(ProcessMap.organization_id == organization_id)
        )
    )
    base = base[:240]  # room for a number within the 255 a name may have
    name, attempt = base, 2
    while name in taken:
        name = f"{base} {attempt}"
        attempt += 1
    return name


async def create_below(
    db: AsyncSession, parent: ProcessMap, *, name: str, created_by: uuid.UUID
) -> ProcessMap:
    """A process of its own for one step of ``parent``, filed where it is.

    Named after the step, which two processes may well both have, so the name
    is made free rather than refused.
    """
    base = name.strip() or f"Part of {parent.name}"
    child = ProcessMap(
        organization_id=parent.organization_id,
        created_by=created_by,
        name=await free_name(db, parent.organization_id, base),
        parent_map_id=parent.id,
        space_id=parent.space_id,
    )
    db.add(child)
    await db.flush()
    return child
