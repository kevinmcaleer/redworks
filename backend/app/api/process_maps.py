import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    get_current_organization_id,
    get_current_user,
    get_owned_map,
    get_writable_map,
    require_editor,
)
from app.database import get_db
from app.models import Edge, Milestone, Node, ProcessMap, User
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
    SubprocessCreate,
)
from app.services import canvas as canvas_service
from app.services import discovery as discovery_service
from app.services import generation as generation_service
from app.services import hierarchy as hierarchy_service
from app.services import mermaid as mermaid_service
from app.services import numbering as numbering_service

router = APIRouter()


@router.post("", response_model=ProcessMapRead, status_code=status.HTTP_201_CREATED)
async def create_map(
    payload: ProcessMapCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    # Creating a map is an editor action; a viewer or contributor gets 403.
    membership: OrganizationMember = Depends(require_editor),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
) -> ProcessMap:
    process_map = ProcessMap(
        organization_id=organization_id,
        created_by=user.id,
        **payload.model_dump(),
    )
    db.add(process_map)
    await db.flush()
    return process_map


@router.get("", response_model=list[ProcessMapRead])
async def list_maps(
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
) -> list[ProcessMap]:
    maps = await db.scalars(
        select(ProcessMap)
        .where(ProcessMap.organization_id == organization_id)
        .order_by(ProcessMap.created_at.desc())
    )
    return list(maps)


@router.get("/{map_id}", response_model=ProcessMapRead)
async def get_map(process_map: ProcessMap = Depends(get_owned_map)) -> ProcessMap:
    return process_map


@router.put("/{map_id}", response_model=ProcessMapRead)
async def update_map(
    payload: ProcessMapUpdate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> ProcessMap:
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(process_map, field, value)
    await db.flush()
    await db.refresh(process_map)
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

    await canvas_service.clear_canvas(db, process_map.id)
    await canvas_service.delete_improvement_areas(db, process_map.id)
    await db.flush()
    await db.delete(process_map)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{map_id}/canvas", response_model=CanvasRead)
async def get_canvas(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> CanvasRead:
    return await canvas_service.load_canvas(db, process_map)


@router.put("/{map_id}/canvas", response_model=CanvasSaveResult)
async def save_canvas(
    payload: CanvasSave,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> CanvasSaveResult:
    """Replace the whole canvas in one transaction.

    Returns 409 without writing anything if ``version`` is not the map's
    current version — see ``app.services.canvas`` for the concurrency contract.
    """
    return await canvas_service.save_canvas(db, process_map.id, payload)


@router.get("/{map_id}/discovery", response_model=DiscoveryRead)
async def get_discovery(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> DiscoveryRead:
    return await discovery_service.load_discovery(db, process_map)


@router.put("/{map_id}/discovery", response_model=DiscoverySaveResult)
async def save_discovery(
    payload: DiscoverySave,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> DiscoverySaveResult:
    """Make the outline match the payload, returning what was stored.

    Shares the map's ``version`` with the canvas save, so editing the same
    blueprint in two views at once conflicts rather than one silently winning.
    """
    return await discovery_service.save_discovery(db, process_map.id, payload)


@router.post("/{map_id}/diagram", response_model=ProcessMapRead)
async def create_diagram(
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> ProcessMap:
    """Generate the process diagram from the discovery outline.

    Deliberately an explicit action rather than something that happens as the
    outline changes: it rewrites flow and layout, so pulling outline changes
    through is a decision, not a side effect. See the one-directional sync
    stance in design/epic.md.
    """
    await generation_service.generate_diagram(db, process_map)
    await db.refresh(process_map)
    return process_map


@router.post("/{map_id}/layout", response_model=ProcessMapRead)
async def reset_layout(
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> ProcessMap:
    """Put every element back where auto-layout says, except what is pinned."""
    await generation_service.reset_layout(db, process_map)
    await db.refresh(process_map)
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

    return await hierarchy_service.make_subprocess(
        db, process_map, nodes, edges, selection, payload.label
    )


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
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Mermaid source for a view. ``view=discovery`` renders the outline."""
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
