"""Bulk canvas load and save.

The editor holds the whole graph in memory and sends it entire, so a save says
what the map *is* rather than what changed: anything the payload omits is
deleted. That keeps the write trivially atomic and the client simple. Roadmap
16 adds element-level operations for real-time collaboration on top of the same
``version`` column this module maintains.

Elements are matched by identity rather than recreated. Until Roadmap 05 a save
deleted everything and inserted it again, which reassigned every id — cheap
then, because nothing outside the canvas referenced a node. It is not cheap
now: the discovery map holds the same nodes, and reassigning their ids on every
diagram save would detach them from their milestones and parents. Matching by
id also stops improvement areas being orphaned by a routine save, which the
delete-and-reinsert version could only work around.
"""
import uuid

from fastapi import HTTPException, status
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Edge, ImprovementArea, Milestone, Node, ProcessMap, Swimlane
from app.schemas.canvas import CanvasRead, CanvasSave, CanvasSaveResult, GridGeometry, NodeRead
from app.services import details as details_service
from app.services import glossary as glossary_service
from app.services import layout as layout_service
from app.services import vocabulary


async def load_canvas(db: AsyncSession, process_map: ProcessMap) -> CanvasRead:
    """Read every element of a map in the order the editor expects."""
    swimlanes = await db.scalars(
        select(Swimlane)
        .where(Swimlane.map_id == process_map.id)
        .order_by(Swimlane.order_index, Swimlane.created_at, Swimlane.id)
    )
    milestones = await db.scalars(
        select(Milestone)
        .where(Milestone.map_id == process_map.id)
        .order_by(Milestone.order_index, Milestone.created_at, Milestone.id)
    )
    nodes = await db.scalars(
        select(Node).where(Node.map_id == process_map.id).order_by(Node.created_at, Node.id)
    )
    edges = await db.scalars(
        select(Edge).where(Edge.map_id == process_map.id).order_by(Edge.created_at, Edge.id)
    )
    swimlanes_list = list(swimlanes)
    milestones_list = list(milestones)
    nodes_list = list(nodes)
    edges_list = list(edges)

    # Which elements carry a problem, so the diagram can mark them. One query
    # for the map rather than one per node: a marker that cost a request each
    # would be a marker nobody switched on.
    counts = await details_service.problem_counts(db, process_map.id)

    return CanvasRead(
        map_id=process_map.id,
        version=process_map.version,
        grid=GridGeometry(
            column_width=layout_service.COLUMN_WIDTH,
            # Computed from content, not constant: bands grow to hold their
            # fullest cell, and the editor snaps to whatever they are.
            lane_height=layout_service.lane_height_for(
                list(nodes_list), list(milestones_list), list(swimlanes_list)
            ),
            node_width=layout_service.NODE_WIDTH,
            node_height=layout_service.NODE_HEIGHT,
            stack_spacing=layout_service.STACK_SPACING,
            event_size=layout_service.EVENT_SIZE,
        ),
        swimlanes=swimlanes_list,
        milestones=milestones_list,
        nodes=[
            NodeRead.model_validate(node).model_copy(
                update={"problem_count": counts.get(node.id, 0)}
            )
            for node in nodes_list
        ],
        edges=edges_list,
    )


async def _lock_and_check_version(
    db: AsyncSession, map_id: uuid.UUID, expected_version: int
) -> ProcessMap:
    """Take a row lock, then reject the save if someone else got there first.

    Locking before comparing is what makes the check meaningful: two concurrent
    saves at the same version serialize here, and the loser sees the winner's
    incremented version.
    """
    process_map = await db.scalar(
        select(ProcessMap).where(ProcessMap.id == map_id).with_for_update()
    )
    if process_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Process map not found")

    if process_map.version != expected_version:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Stale canvas: map is at version {process_map.version}, "
            f"save carried version {expected_version}. Reload and reapply.",
        )
    return process_map


async def clear_canvas(db: AsyncSession, map_id: uuid.UUID) -> None:
    """Remove every element of a map, respecting foreign keys.

    Only used when the map itself is being deleted. A save does not go through
    here — it reconciles, so that elements keep their ids.
    """
    await db.execute(
        update(ImprovementArea)
        .where(ImprovementArea.map_id == map_id)
        .values(node_id=None)
    )
    await db.execute(delete(Edge).where(Edge.map_id == map_id))
    await db.execute(delete(Node).where(Node.map_id == map_id))
    await db.execute(delete(Milestone).where(Milestone.map_id == map_id))
    await db.execute(delete(Swimlane).where(Swimlane.map_id == map_id))


async def delete_improvement_areas(db: AsyncSession, map_id: uuid.UUID) -> None:
    """Drop a map's improvement areas outright.

    Only used when the map itself is going away — ``clear_canvas`` deliberately
    preserves them.
    """
    await db.execute(delete(ImprovementArea).where(ImprovementArea.map_id == map_id))


def _require_local_id(mapping: dict[str, uuid.UUID], local_id: str, kind: str) -> uuid.UUID:
    resolved = mapping.get(local_id)
    if resolved is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"Edge references unknown {kind} local_id {local_id!r}",
        )
    return resolved


async def _load_existing(db: AsyncSession, model, map_id: uuid.UUID) -> dict[uuid.UUID, object]:
    rows = await db.scalars(select(model).where(model.map_id == map_id))
    return {row.id: row for row in rows}


def _id_for_new(local_id: str) -> uuid.UUID:
    try:
        return uuid.UUID(local_id)
    except ValueError:
        return uuid.uuid4()


def _match(existing: dict[uuid.UUID, object], local_id: str):
    """The stored element a ``local_id`` refers to, if it refers to one.

    A client sends the persisted id as ``local_id`` for anything it loaded, and
    an invented string for anything it has just created. So a local_id that
    parses as a UUID *and* names a row on this map is an update; everything
    else is an insert.
    """
    try:
        candidate = uuid.UUID(local_id)
    except ValueError:
        return None
    return existing.get(candidate)


class _Reconciler:
    """Applies one element type's payload, tracking what survived.

    Held together in a class only so the three collections — what exists, what
    the payload touched, and the local_id mapping — cannot get out of step with
    each other.
    """

    def __init__(self, existing: dict[uuid.UUID, object]):
        self.existing = existing
        self.touched: set[uuid.UUID] = set()
        self.ids: dict[str, uuid.UUID] = {}
        self.rows: dict[str, object] = {}

    def resolve(self, local_id: str, make_new, apply) -> object:
        row = _match(self.existing, local_id)
        if row is None:
            # A local_id that is a UUID but names no row keeps that UUID as
            # the new row's id. For an ordinary save this changes nothing —
            # fresh client ids are fresh either way — but it is what lets a
            # snapshot restore revive a deleted element under its original
            # id, so deep links and references survive the round trip.
            row = make_new(_id_for_new(local_id))
        apply(row)
        self.touched.add(row.id)
        self.ids[local_id] = row.id
        self.rows[local_id] = row
        return row

    @property
    def removed(self) -> list[uuid.UUID]:
        return [row_id for row_id in self.existing if row_id not in self.touched]


async def _reconcile_swimlanes(
    db: AsyncSession, map_id: uuid.UUID, payload: CanvasSave
) -> _Reconciler:
    state = _Reconciler(await _load_existing(db, Swimlane, map_id))
    for lane in payload.swimlanes:
        def make_new(new_id: uuid.UUID) -> Swimlane:
            row = Swimlane(id=new_id, map_id=map_id, name=lane.name)
            db.add(row)
            return row

        def apply(row: Swimlane) -> None:
            row.name = lane.name
            row.role = lane.role
            row.color = lane.color
            row.order_index = lane.order_index

        state.resolve(lane.local_id, make_new, apply)
    return state


async def _reconcile_milestones(
    db: AsyncSession, map_id: uuid.UUID, payload: CanvasSave
) -> _Reconciler:
    state = _Reconciler(await _load_existing(db, Milestone, map_id))
    for milestone in payload.milestones:
        def make_new(new_id: uuid.UUID) -> Milestone:
            row = Milestone(id=new_id, map_id=map_id, name=milestone.name)
            db.add(row)
            return row

        def apply(row: Milestone) -> None:
            row.name = milestone.name
            row.color = milestone.color
            row.order_index = milestone.order_index

        state.resolve(milestone.local_id, make_new, apply)
    return state


async def _reconcile_nodes(
    db: AsyncSession,
    map_id: uuid.UUID,
    payload: CanvasSave,
    swimlanes: _Reconciler,
    milestones: _Reconciler,
) -> _Reconciler:
    """Apply node rows, then their parent links.

    Parents are resolved in a second pass because a payload may list a child
    before its parent, and neither order is wrong.
    """
    state = _Reconciler(await _load_existing(db, Node, map_id))

    for node in payload.nodes:
        swimlane_id = node.swimlane_id
        if node.swimlane_local_id is not None:
            swimlane_id = _require_local_id(
                swimlanes.ids, node.swimlane_local_id, "swimlane"
            )
        milestone_id = node.milestone_id
        if node.milestone_local_id is not None:
            milestone_id = _require_local_id(
                milestones.ids, node.milestone_local_id, "milestone"
            )

        def make_new(new_id: uuid.UUID) -> Node:
            row = Node(
                id=new_id,
                map_id=map_id,
                kind=node.kind,
                subtype=node.subtype,
                position_x=node.position_x,
                position_y=node.position_y,
            )
            db.add(row)
            return row

        def apply(row: Node) -> None:
            row.swimlane_id = swimlane_id
            row.milestone_id = milestone_id
            row.linked_map_id = node.linked_map_id
            row.kind = node.kind
            row.subtype = node.subtype
            row.label = node.label
            row.description = node.description
            row.participant = node.participant
            row.custom_number = node.custom_number
            row.color = node.color
            row.position_x = node.position_x
            row.position_y = node.position_y
            row.width = node.width
            row.height = node.height
            row.order_index = node.order_index
            row.pinned = node.pinned
            # Keys that mean nothing for this element type are dropped rather
            # than carried: a value nobody reads is one that gets believed.
            row.data = vocabulary.normalise(node.kind, node.subtype, node.data)

        state.resolve(node.local_id, make_new, apply)

    for node in payload.nodes:
        parent_id = node.parent_node_id
        if node.parent_local_id is not None:
            parent_id = _require_local_id(state.ids, node.parent_local_id, "node")
        state.rows[node.local_id].parent_node_id = parent_id

        attached_id = node.attached_to_node_id
        if node.attached_to_local_id is not None:
            attached_id = _require_local_id(state.ids, node.attached_to_local_id, "node")
        state.rows[node.local_id].attached_to_node_id = attached_id

    _check_vocabulary(payload, state)

    return state


def _check_vocabulary(payload: CanvasSave, state: _Reconciler) -> None:
    """Refuse a payload the element vocabulary does not allow.

    Checked over the payload rather than the stored rows, so a save that would
    produce a second normal start is rejected before anything is written.
    """
    elements = []
    for node in payload.nodes:
        attached = node.attached_to_local_id
        if attached is None and node.attached_to_node_id is not None:
            attached = str(node.attached_to_node_id)
        elements.append(
            vocabulary.Element(
                key=node.local_id,
                kind=node.kind,
                subtype=node.subtype,
                attached_to=attached,
                interrupting=(node.data or {}).get("interrupting", True) is not False,
            )
        )

    try:
        vocabulary.check(elements)
    except vocabulary.VocabularyError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error


async def _reconcile_edges(
    db: AsyncSession, map_id: uuid.UUID, payload: CanvasSave, nodes: _Reconciler
) -> _Reconciler:
    state = _Reconciler(await _load_existing(db, Edge, map_id))
    for edge in payload.edges:
        source_id = _require_local_id(nodes.ids, edge.source_local_id, "node")
        target_id = _require_local_id(nodes.ids, edge.target_local_id, "node")

        def make_new(new_id: uuid.UUID) -> Edge:
            row = Edge(
                id=new_id,
                map_id=map_id,
                source_node_id=source_id,
                target_node_id=target_id,
            )
            db.add(row)
            return row

        def apply(row: Edge) -> None:
            row.source_node_id = source_id
            row.target_node_id = target_id
            row.label = edge.label
            row.edge_type = edge.edge_type
            row.waypoints = edge.waypoints
            row.source_handle = edge.source_handle
            row.target_handle = edge.target_handle

        state.resolve(edge.local_id, make_new, apply)
    return state


async def _delete_absent(
    db: AsyncSession, edges: _Reconciler, nodes: _Reconciler,
    milestones: _Reconciler, swimlanes: _Reconciler,
) -> None:
    """Remove what the payload left out, in an order foreign keys allow.

    Edges first, so no edge is left pointing at a deleted node. Nodes next, and
    the improvement areas that annotated them fall back to map level rather
    than being deleted — losing a flagged problem to a routine save would be
    worse than losing its precise anchor.
    """
    if edges.removed:
        await db.execute(delete(Edge).where(Edge.id.in_(edges.removed)))
    if nodes.removed:
        await db.execute(
            update(ImprovementArea)
            .where(ImprovementArea.node_id.in_(nodes.removed))
            .values(node_id=None)
        )
        await db.execute(delete(Node).where(Node.id.in_(nodes.removed)))
    if milestones.removed:
        await db.execute(delete(Milestone).where(Milestone.id.in_(milestones.removed)))
    if swimlanes.removed:
        await db.execute(delete(Swimlane).where(Swimlane.id.in_(swimlanes.removed)))
    await db.flush()


async def save_canvas(
    db: AsyncSession, map_id: uuid.UUID, payload: CanvasSave
) -> CanvasSaveResult:
    """Make a map's canvas match the payload atomically, bumping its version.

    Raises 409 without touching anything if the payload's version is stale, and
    422 if an edge references a node absent from the same payload. Both leave
    the transaction to be rolled back by the session dependency.
    """
    process_map = await _lock_and_check_version(db, map_id, payload.version)

    swimlanes = await _reconcile_swimlanes(db, map_id, payload)
    milestones = await _reconcile_milestones(db, map_id, payload)
    await db.flush()

    nodes = await _reconcile_nodes(db, map_id, payload, swimlanes, milestones)
    edges = await _reconcile_edges(db, map_id, payload, nodes)
    await db.flush()

    await _delete_absent(db, edges, nodes, milestones, swimlanes)

    await glossary_service.capture_participants(
        db, process_map.organization_id, (node.participant for node in payload.nodes)
    )

    process_map.version += 1
    await db.flush()

    return CanvasSaveResult(
        map_id=map_id,
        version=process_map.version,
        swimlane_ids=swimlanes.ids,
        milestone_ids=milestones.ids,
        node_ids=nodes.ids,
        edge_ids=edges.ids,
    )
