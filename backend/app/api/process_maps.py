import uuid

from fastapi import APIRouter, Depends, Response, status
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
from app.models import Edge, Node, ProcessMap, User
from app.models.membership import OrganizationMember
from app.schemas import (
    CanvasRead,
    CanvasSave,
    CanvasSaveResult,
    ProcessMapCreate,
    ProcessMapRead,
    ProcessMapUpdate,
)
from app.services import canvas as canvas_service
from app.services import mermaid as mermaid_service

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


@router.get("/{map_id}/mermaid")
async def export_mermaid(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    nodes = list(
        await db.scalars(
            select(Node).where(Node.map_id == process_map.id).order_by(Node.created_at)
        )
    )
    edges = list(
        await db.scalars(
            select(Edge).where(Edge.map_id == process_map.id).order_by(Edge.created_at)
        )
    )
    return {"mermaid": mermaid_service.generate_mermaid(nodes, edges)}
