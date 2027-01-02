import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    get_current_organization_id,
    get_current_user,
    get_membership,
    get_owned_map,
    get_writable_map,
    require_editor,
)
from app.database import get_db
from app.models import Edge, Milestone, Node, ProcessMap, User, revision_kinds, roles
from app.models.membership import OrganizationMember
from app.schemas import (
    CallerRead,
    CanvasRead,
    CanvasSave,
    CanvasSaveResult,
    DiscoveryRead,
    DiscoverySave,
    DiscoverySaveResult,
    NodeRead,
    ProcessMapCreate,
    ProcessMapRead,
    ProcessMapUpdate,
    StateRead,
    StatesRead,
    SubprocessCreate,
)
from app.schemas.overview import (
    MapOverviewRead,
)
from app.services import canvas as canvas_service
from app.services import discovery as discovery_service
from app.services import generation as generation_service
from app.services import hierarchy as hierarchy_service
from app.services import landscape as landscape_service
from app.services import mermaid as mermaid_service
from app.services import numbering as numbering_service
from app.services import overview as overview_service
from app.services import published as published_service
from app.services import revisions as revisions_service
from app.services import snapshots as snapshots_service

router = APIRouter()


async def _published_snapshot_or_404(db: AsyncSession, process_map: ProcessMap):
    """The snapshot a published read serves, or an honest refusal.

    A viewer can only reach this with a published map — the ownership
    dependency already 404s them otherwise — so the refusal here is for an
    editor who asked for the published view of something never published.
    """
    snapshot = await snapshots_service.published_snapshot(db, process_map)
    if snapshot is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, "This blueprint has never been published."
        )
    return snapshot


def _wants_published(membership: OrganizationMember, published: bool) -> bool:
    """Viewers are forced onto the published version; editors may ask for it."""
    return published or membership.role == roles.VIEWER


@router.post("", response_model=ProcessMapRead, status_code=status.HTTP_201_CREATED)
async def create_map(
    payload: ProcessMapCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    # Creating a map is an editor action; a viewer or contributor gets 403.
    membership: OrganizationMember = Depends(require_editor),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
) -> ProcessMap:
    from app.services import spaces as spaces_service

    access = await spaces_service.access_for(db, membership)
    if payload.artifact_type == "decision":
        # Compose Decisions is its own privilege — an editor who may draw
        # blueprints in a space may still not author its business rules.
        if not access.can_compose(payload.space_id):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                "Creating decisions here needs the Compose Decisions privilege.",
            )
    elif payload.space_id is not None and not access.can_blueprint(payload.space_id):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Creating here needs the Blueprint Processes privilege on this space.",
        )

    fields = payload.model_dump(exclude={"number_if_taken"})
    if payload.number_if_taken:
        fields["name"] = await landscape_service.free_name(
            db, organization_id, payload.name
        )
    process_map = ProcessMap(
        organization_id=organization_id, created_by=user.id, **fields
    )
    db.add(process_map)
    await db.flush()
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.MAP_CREATED,
        detail=f"Created '{process_map.name}'",
    )
    return process_map


@router.get("", response_model=list[ProcessMapRead])
async def list_maps(
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> list[ProcessMap]:
    """The blueprints this caller may know exist."""
    from app.services import spaces as spaces_service
    from app.services import tags as tags_service

    maps = await spaces_service.visible_maps(db, membership, include_archived)

    tag_names = await tags_service.tags_for(
        db, tags_service.MAP, [process_map.id for process_map in maps]
    )
    return [
        ProcessMapRead.model_validate(process_map).model_copy(
            update={"tags": tag_names.get(process_map.id, [])}
        )
        for process_map in maps
    ]


@router.get("/overview", response_model=list[MapOverviewRead])
async def list_overviews(
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> list[MapOverviewRead]:
    """Steps, systems and pain points per process, from the working versions.

    Empty for a viewer, who only reads what is published.
    """
    from app.services import spaces as spaces_service

    if membership.role == roles.VIEWER:
        return []
    maps = await spaces_service.visible_maps(db, membership, include_archived=True)
    overviews = await overview_service.read(db, [row.id for row in maps])
    return [
        MapOverviewRead(map_id=map_id, **vars(overview))
        for map_id, overview in overviews.items()
    ]


@router.get("/{map_id}", response_model=ProcessMapRead)
async def get_map(process_map: ProcessMap = Depends(get_owned_map)) -> ProcessMap:
    return process_map


@router.put("/{map_id}", response_model=ProcessMapRead)
async def update_map(
    payload: ProcessMapUpdate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ProcessMap:
    changes = payload.model_dump(exclude_unset=True)
    was = process_map.status

    for field, value in changes.items():
        setattr(process_map, field, value)
    await db.flush()
    await db.refresh(process_map)

    if changes.get("status") == "archived" and was != "archived":
        await revisions_service.record(
            db, process_map.id, user, revision_kinds.MAP_ARCHIVED, detail="Archived"
        )
    elif was == "archived" and changes.get("status") not in (None, "archived"):
        await revisions_service.record(
            db, process_map.id, user, revision_kinds.MAP_UNARCHIVED, detail="Unarchived"
        )
    elif changes:
        await revisions_service.record(
            db, process_map.id, user, revision_kinds.MAP_UPDATED,
            detail=f"Changed {', '.join(sorted(changes))}",
        )
    return process_map


@router.delete("/{map_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_map(
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Response:
    # Steps in *other* maps that called this one survive the delete, flagged.
    # Doing this first is the point: after the delete the name is gone, and the
    # name is the useful half of the flag.
    callers = await db.scalars(
        select(Node).where(Node.linked_map_id == process_map.id)
    )
    for caller in callers:
        caller.data = hierarchy_service.flag_lost_link(caller, process_map.name)
        # Cleared here rather than left to ON DELETE SET NULL: the constraint
        # is a backstop for rows deleted by other routes, but a session holding
        # this node would go on reporting a target that no longer exists.
        caller.linked_map_id = None

    # Its future state becomes a process of its own, for the same reason.
    future = await db.scalar(
        select(ProcessMap).where(ProcessMap.current_state_id == process_map.id)
    )
    if future is not None:
        future.current_state_id = None

    await canvas_service.clear_canvas(db, process_map.id)
    await canvas_service.delete_improvement_areas(db, process_map.id)
    await db.flush()
    await db.delete(process_map)
    # get_db commits after the response has gone. The page reads the landscape
    # again as soon as it hears back, and must not find the process still there.
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{map_id}/canvas", response_model=CanvasRead)
async def get_canvas(
    published: bool = False,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> CanvasRead:
    if _wants_published(membership, published):
        snapshot = await _published_snapshot_or_404(db, process_map)
        return published_service.canvas_read(process_map, snapshot)
    return await canvas_service.load_canvas(db, process_map)


@router.put("/{map_id}/canvas", response_model=CanvasSaveResult)
async def save_canvas(
    payload: CanvasSave,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> CanvasSaveResult:
    """Replace the whole canvas in one transaction.

    Returns 409 without writing anything if ``version`` is not the map's
    current version — see ``app.services.canvas`` for the concurrency contract.
    """
    result = await canvas_service.save_canvas(db, process_map.id, payload)
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.CANVAS_SAVED,
        detail=f"Diagram saved: {len(payload.nodes)} elements, {len(payload.edges)} lines",
    )
    return result


@router.get("/{map_id}/discovery", response_model=DiscoveryRead)
async def get_discovery(
    published: bool = False,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> DiscoveryRead:
    if _wants_published(membership, published):
        snapshot = await _published_snapshot_or_404(db, process_map)
        return published_service.discovery_read(process_map, snapshot)
    return await discovery_service.load_discovery(db, process_map)


@router.put("/{map_id}/discovery", response_model=DiscoverySaveResult)
async def save_discovery(
    payload: DiscoverySave,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> DiscoverySaveResult:
    """Make the outline match the payload, returning what was stored.

    Shares the map's ``version`` with the canvas save, so editing the same
    blueprint in two views at once conflicts rather than one silently winning.
    """
    result = await discovery_service.save_discovery(db, process_map.id, payload)
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.OUTLINE_SAVED,
        detail="Discovery outline saved",
    )
    # As in delete_map: the documents register is read again straight after.
    await db.commit()
    return result


@router.post("/{map_id}/diagram", response_model=ProcessMapRead)
async def create_diagram(
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ProcessMap:
    """Generate the process diagram from the discovery outline.

    Deliberately an explicit action: it resets the layout, and the reading
    order too unless the flow has been shaped by hand. Smaller outline edits
    reach the diagram as they are saved. See design/epic.md.
    """
    await generation_service.generate_diagram(db, process_map)
    await db.refresh(process_map)
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.DIAGRAM_GENERATED,
        detail="Diagram generated from the outline",
    )
    return process_map


@router.post("/{map_id}/layout", response_model=ProcessMapRead)
async def reset_layout(
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ProcessMap:
    """Put every element back where auto-layout says, except what is pinned."""
    await generation_service.reset_layout(db, process_map)
    await db.refresh(process_map)
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.LAYOUT_RESET, detail="Layout reset"
    )
    return process_map


@router.post(
    "/{map_id}/subprocess",
    response_model=NodeRead,
    status_code=status.HTTP_201_CREATED,
)
async def convert_to_subprocess(
    payload: SubprocessCreate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Node:
    """Fold a contiguous run of work into one subprocess.

    Refused with 422 and an explanation when the selection is not one connected
    run with a single way in and a single way out: those are the conditions
    under which "this piece of process" is a thing that can be a level of its
    own. The person who made the selection is the only one who can fix it, so
    the refusal says which of the conditions failed.
    """
    nodes = list(
        await db.scalars(
            select(Node)
            .where(Node.map_id == process_map.id)
            .order_by(Node.order_index, Node.created_at, Node.id)
        )
    )
    edges = list(
        await db.scalars(
            select(Edge).where(Edge.map_id == process_map.id).order_by(Edge.created_at, Edge.id)
        )
    )

    selection = list(payload.node_ids)
    if refusal := hierarchy_service.contiguity_refusal(nodes, edges, selection):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=refusal.reason
        )

    subprocess = await hierarchy_service.make_subprocess(
        db, process_map, nodes, edges, selection, payload.label
    )
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.SUBPROCESS_CREATED,
        target_kind="node", target_id=subprocess.id, target_label=subprocess.label,
        detail=f"Folded {len(selection)} steps into '{subprocess.label}'",
    )
    return subprocess


@router.get("/{map_id}/callers", response_model=list[CallerRead])
async def get_callers(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> list[CallerRead]:
    """Which maps call this one, and from which step.

    A linked process is referenced rather than contained, so it may be called
    from several parents — that is the point of linking rather than nesting.
    Drilling down from one of them has to be able to come back to *that* one,
    and a child cannot know which parent you arrived from, so the breadcrumb is
    built from the caller the client names and this is the list it chooses from.
    """
    rows = await db.execute(
        select(Node, ProcessMap.name)
        .join(ProcessMap, ProcessMap.id == Node.map_id)
        .where(Node.linked_map_id == process_map.id)
        .order_by(ProcessMap.name, Node.order_index, Node.id)
    )
    return [
        CallerRead(
            map_id=node.map_id,
            map_name=map_name,
            node_id=node.id,
            node_label=node.label,
        )
        for node, map_name in rows
    ]


@router.get("/{map_id}/states", response_model=StatesRead)
async def get_states(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> StatesRead:
    """The other half of a process: what it is now, or what it is to become."""
    from app.services import spaces as spaces_service

    current_id = process_map.current_state_id or process_map.id
    # Archived ones included: a future state on the shelf still holds the place.
    seen = await spaces_service.visible_maps(db, membership, include_archived=True)
    current = next((each for each in seen if each.id == current_id), None)
    future = next((each for each in seen if each.current_state_id == current_id), None)
    return StatesRead(
        current=StateRead.model_validate(current) if current else None,
        future=StateRead.model_validate(future) if future else None,
    )


@router.post(
    "/{map_id}/future-state",
    response_model=ProcessMapRead,
    status_code=status.HTTP_201_CREATED,
)
async def create_future_state(
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ProcessMap:
    """Start a future state as a copy, so that what changes is what was changed."""
    if process_map.artifact_type != "process":
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Only a process has a future state."
        )
    if process_map.current_state_id is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This is already the future state of a process."
        )
    if await db.scalar(
        select(ProcessMap.id).where(ProcessMap.current_state_id == process_map.id)
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This process already has a future state."
        )

    # Room for the ending within the 255 a name may have.
    name = await snapshots_service.free_name(
        db, process_map.organization_id, f"{process_map.name[:225]} (future state)"
    )
    future = await snapshots_service.duplicate_map(
        db,
        process_map,
        name=name,
        space_id=process_map.space_id,
        created_by=user.id,
        current_state_id=process_map.id,
    )
    await revisions_service.record(
        db, future.id, user, revision_kinds.MAP_CREATED,
        detail=f"Started as the future state of '{process_map.name}'",
    )
    await db.refresh(future)
    return future


@router.get("/{map_id}/numbering")
async def get_numbering(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """The number each activity carries, and any that clash.

    Computed rather than stored: a derived number is a function of the flow, so
    storing it would mean a second answer that goes stale the moment anything
    is inserted. Only the *custom* numbers are persisted.
    """
    nodes = list(
        await db.scalars(
            select(Node)
            .where(Node.map_id == process_map.id)
            .order_by(Node.order_index, Node.created_at, Node.id)
        )
    )
    edges = list(
        await db.scalars(
            select(Edge).where(Edge.map_id == process_map.id).order_by(Edge.created_at, Edge.id)
        )
    )

    numbered = numbering_service.number_activities(nodes, edges)
    return {
        "show_numbering": process_map.show_numbering,
        "numbers": [
            {
                "node_id": str(entry.node_id),
                "number": entry.number,
                "duplicate": entry.duplicate,
                "custom": entry.custom,
            }
            for entry in numbered
        ],
        "duplicates": numbering_service.duplicates(numbered),
    }


@router.get("/{map_id}/mermaid")
async def export_mermaid(
    view: str = "diagram",
    published: bool = False,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> dict[str, str]:
    """Mermaid source for a view. ``view=discovery`` renders the outline."""
    if _wants_published(membership, published):
        snapshot = await _published_snapshot_or_404(db, process_map)
        return {"mermaid": published_service.mermaid(process_map, snapshot, view)}

    nodes = list(
        await db.scalars(
            select(Node).where(Node.map_id == process_map.id).order_by(Node.created_at, Node.id)
        )
    )
    if view == "discovery":
        milestones = list(
            await db.scalars(
                select(Milestone)
                .where(Milestone.map_id == process_map.id)
                .order_by(Milestone.order_index, Milestone.created_at, Milestone.id)
            )
        )
        return {"mermaid": mermaid_service.generate_discovery_mermaid(milestones, nodes)}

    edges = list(
        await db.scalars(
            select(Edge).where(Edge.map_id == process_map.id).order_by(Edge.created_at, Edge.id)
        )
    )
    return {"mermaid": mermaid_service.generate_mermaid(nodes, edges)}
