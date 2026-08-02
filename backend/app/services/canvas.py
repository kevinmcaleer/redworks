"""Bulk canvas load and save.

The canvas is saved as a full replace rather than a diff: the editor holds the
whole graph in memory, so sending it entire is simpler than reconciling
element-level operations, and it makes the write trivially atomic. Roadmap 16
adds element-level operations for real-time collaboration on top of the same
``version`` column this module maintains.
"""
import uuid

from fastapi import HTTPException, status
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Edge, ImprovementArea, Node, ProcessMap, Swimlane
from app.schemas.canvas import CanvasRead, CanvasSave, CanvasSaveResult


async def load_canvas(db: AsyncSession, process_map: ProcessMap) -> CanvasRead:
    """Read every element of a map in the order the editor expects."""
    swimlanes = await db.scalars(
        select(Swimlane)
        .where(Swimlane.map_id == process_map.id)
        .order_by(Swimlane.order_index, Swimlane.created_at)
    )
    nodes = await db.scalars(
        select(Node).where(Node.map_id == process_map.id).order_by(Node.created_at)
    )
    edges = await db.scalars(
        select(Edge).where(Edge.map_id == process_map.id).order_by(Edge.created_at)
    )
    return CanvasRead(
        map_id=process_map.id,
        version=process_map.version,
        swimlanes=list(swimlanes),
        nodes=list(nodes),
        edges=list(edges),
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
    """Remove existing elements, respecting foreign keys.

    Improvement areas outlive the elements they annotate: a full replace assigns
    new node ids, so node-level annotations are detached to map level rather
    than deleted. Losing a user's flagged problem to a routine save would be
    worse than losing its precise anchor.
    """
    await db.execute(
        update(ImprovementArea)
        .where(ImprovementArea.map_id == map_id)
        .values(node_id=None)
    )
    await db.execute(delete(Edge).where(Edge.map_id == map_id))
    await db.execute(delete(Node).where(Node.map_id == map_id))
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


async def _insert_swimlanes(
    db: AsyncSession, map_id: uuid.UUID, payload: CanvasSave
) -> dict[str, uuid.UUID]:
    ids: dict[str, uuid.UUID] = {}
    for lane in payload.swimlanes:
        # Ids are assigned here rather than left to the column default so the
        # local_id mapping can be built before the flush.
        row = Swimlane(
            id=uuid.uuid4(),
            map_id=map_id,
            name=lane.name,
            role=lane.role,
            color=lane.color,
            order_index=lane.order_index,
        )
        db.add(row)
        ids[lane.local_id] = row.id
    return ids


async def _insert_nodes(
    db: AsyncSession,
    map_id: uuid.UUID,
    payload: CanvasSave,
    swimlane_ids: dict[str, uuid.UUID],
) -> dict[str, uuid.UUID]:
    ids: dict[str, uuid.UUID] = {}
    for node in payload.nodes:
        swimlane_id = node.swimlane_id
        if node.swimlane_local_id is not None:
            swimlane_id = _require_local_id(
                swimlane_ids, node.swimlane_local_id, "swimlane"
            )
        row = Node(
            id=uuid.uuid4(),
            map_id=map_id,
            swimlane_id=swimlane_id,
            linked_map_id=node.linked_map_id,
            type=node.type,
            label=node.label,
            description=node.description,
            position_x=node.position_x,
            position_y=node.position_y,
            width=node.width,
            height=node.height,
            data=node.data,
        )
        db.add(row)
        ids[node.local_id] = row.id
    return ids


async def _insert_edges(
    db: AsyncSession,
    map_id: uuid.UUID,
    payload: CanvasSave,
    node_ids: dict[str, uuid.UUID],
) -> dict[str, uuid.UUID]:
    ids: dict[str, uuid.UUID] = {}
    for edge in payload.edges:
        row = Edge(
            id=uuid.uuid4(),
            map_id=map_id,
            source_node_id=_require_local_id(node_ids, edge.source_local_id, "node"),
            target_node_id=_require_local_id(node_ids, edge.target_local_id, "node"),
            label=edge.label,
            edge_type=edge.edge_type,
            waypoints=edge.waypoints,
        )
        db.add(row)
        ids[edge.local_id] = row.id
    return ids


async def save_canvas(
    db: AsyncSession, map_id: uuid.UUID, payload: CanvasSave
) -> CanvasSaveResult:
    """Replace a map's canvas atomically, bumping its version.

    Raises 409 without touching anything if the payload's version is stale, and
    422 if an edge references a node absent from the same payload. Both leave
    the transaction to be rolled back by the session dependency.
    """
    process_map = await _lock_and_check_version(db, map_id, payload.version)

    await clear_canvas(db, map_id)
    await db.flush()

    swimlane_ids = await _insert_swimlanes(db, map_id, payload)
    node_ids = await _insert_nodes(db, map_id, payload, swimlane_ids)
    edge_ids = await _insert_edges(db, map_id, payload, node_ids)

    process_map.version += 1
    await db.flush()

    return CanvasSaveResult(
        map_id=map_id,
        version=process_map.version,
        swimlane_ids=swimlane_ids,
        node_ids=node_ids,
        edge_ids=edge_ids,
    )
