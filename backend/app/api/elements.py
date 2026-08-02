"""Per-element CRUD for the canvas.

The editor saves through the bulk endpoint in ``process_maps``; these routes
exist so the API is complete and scriptable, and so integrations can touch a
single element without reading and rewriting the whole map.
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_owned_map, get_writable_map
from app.database import get_db
from app.models import Edge, ImprovementArea, Node, ProcessMap, Swimlane
from app.schemas import (
    EdgeCreate,
    EdgeRead,
    EdgeUpdate,
    NodeCreate,
    NodeRead,
    NodeUpdate,
    SwimlaneCreate,
    SwimlaneRead,
    SwimlaneUpdate,
)

router = APIRouter()


async def _get_child(db: AsyncSession, model, element_id: uuid.UUID, map_id: uuid.UUID):
    """Fetch an element, 404ing unless it belongs to the given map."""
    element = await db.get(model, element_id)
    if element is None or element.map_id != map_id:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, f"{model.__name__} not found on this map"
        )
    return element


def _apply(element, payload) -> None:
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(element, field, value)


async def _validate_node_refs(
    db: AsyncSession, map_id: uuid.UUID, *node_ids: uuid.UUID | None
) -> None:
    """Reject edges pointing at nodes on another map (or at nothing)."""
    for node_id in node_ids:
        if node_id is not None:
            await _get_child(db, Node, node_id, map_id)


# --------------------------------------------------------------- swimlanes


@router.get("/{map_id}/swimlanes", response_model=list[SwimlaneRead])
async def list_swimlanes(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> list[Swimlane]:
    lanes = await db.scalars(
        select(Swimlane)
        .where(Swimlane.map_id == process_map.id)
        .order_by(Swimlane.order_index, Swimlane.created_at)
    )
    return list(lanes)


@router.post(
    "/{map_id}/swimlanes",
    response_model=SwimlaneRead,
    status_code=status.HTTP_201_CREATED,
)
async def create_swimlane(
    payload: SwimlaneCreate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Swimlane:
    lane = Swimlane(map_id=process_map.id, **payload.model_dump())
    db.add(lane)
    await db.flush()
    return lane


@router.put("/{map_id}/swimlanes/{swimlane_id}", response_model=SwimlaneRead)
async def update_swimlane(
    swimlane_id: uuid.UUID,
    payload: SwimlaneUpdate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Swimlane:
    lane = await _get_child(db, Swimlane, swimlane_id, process_map.id)
    _apply(lane, payload)
    await db.flush()
    await db.refresh(lane)
    return lane


@router.delete(
    "/{map_id}/swimlanes/{swimlane_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_swimlane(
    swimlane_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Response:
    lane = await _get_child(db, Swimlane, swimlane_id, process_map.id)
    # Nodes outlive their lane; they simply become unassigned.
    for node in await db.scalars(select(Node).where(Node.swimlane_id == lane.id)):
        node.swimlane_id = None
    await db.flush()
    await db.delete(lane)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------------- nodes


@router.get("/{map_id}/nodes", response_model=list[NodeRead])
async def list_nodes(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> list[Node]:
    nodes = await db.scalars(
        select(Node).where(Node.map_id == process_map.id).order_by(Node.created_at)
    )
    return list(nodes)


@router.post(
    "/{map_id}/nodes", response_model=NodeRead, status_code=status.HTTP_201_CREATED
)
async def create_node(
    payload: NodeCreate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Node:
    if payload.swimlane_id is not None:
        await _get_child(db, Swimlane, payload.swimlane_id, process_map.id)
    node = Node(map_id=process_map.id, **payload.model_dump())
    db.add(node)
    await db.flush()
    return node


@router.put("/{map_id}/nodes/{node_id}", response_model=NodeRead)
async def update_node(
    node_id: uuid.UUID,
    payload: NodeUpdate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Node:
    node = await _get_child(db, Node, node_id, process_map.id)
    if payload.swimlane_id is not None:
        await _get_child(db, Swimlane, payload.swimlane_id, process_map.id)
    _apply(node, payload)
    await db.flush()
    await db.refresh(node)
    return node


@router.delete("/{map_id}/nodes/{node_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_node(
    node_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Response:
    node = await _get_child(db, Node, node_id, process_map.id)
    # Edges cannot outlive an endpoint, and annotations fall back to map level.
    await db.execute(
        delete(Edge).where(
            (Edge.source_node_id == node.id) | (Edge.target_node_id == node.id)
        )
    )
    await db.execute(
        update(ImprovementArea)
        .where(ImprovementArea.node_id == node.id)
        .values(node_id=None)
    )
    await db.flush()
    await db.delete(node)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------------- edges


@router.get("/{map_id}/edges", response_model=list[EdgeRead])
async def list_edges(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> list[Edge]:
    edges = await db.scalars(
        select(Edge).where(Edge.map_id == process_map.id).order_by(Edge.created_at)
    )
    return list(edges)


@router.post(
    "/{map_id}/edges", response_model=EdgeRead, status_code=status.HTTP_201_CREATED
)
async def create_edge(
    payload: EdgeCreate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Edge:
    await _validate_node_refs(
        db, process_map.id, payload.source_node_id, payload.target_node_id
    )
    edge = Edge(map_id=process_map.id, **payload.model_dump())
    db.add(edge)
    await db.flush()
    return edge


@router.put("/{map_id}/edges/{edge_id}", response_model=EdgeRead)
async def update_edge(
    edge_id: uuid.UUID,
    payload: EdgeUpdate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Edge:
    edge = await _get_child(db, Edge, edge_id, process_map.id)
    await _validate_node_refs(
        db, process_map.id, payload.source_node_id, payload.target_node_id
    )
    _apply(edge, payload)
    await db.flush()
    await db.refresh(edge)
    return edge


@router.delete("/{map_id}/edges/{edge_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_edge(
    edge_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Response:
    edge = await _get_child(db, Edge, edge_id, process_map.id)
    await db.delete(edge)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
