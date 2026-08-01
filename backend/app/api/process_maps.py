from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db

router = APIRouter()


@router.post("/")
async def create_map(db: AsyncSession = Depends(get_db)):
    pass


@router.get("/")
async def list_maps(db: AsyncSession = Depends(get_db)):
    pass


@router.get("/{map_id}")
async def get_map(map_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.put("/{map_id}")
async def update_map(map_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.delete("/{map_id}")
async def delete_map(map_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.get("/{map_id}/nodes")
async def list_nodes(map_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.post("/{map_id}/nodes")
async def create_node(map_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.put("/{map_id}/nodes/{node_id}")
async def update_node(map_id: str, node_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.delete("/{map_id}/nodes/{node_id}")
async def delete_node(map_id: str, node_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.get("/{map_id}/edges")
async def list_edges(map_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.post("/{map_id}/edges")
async def create_edge(map_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.put("/{map_id}/edges/{edge_id}")
async def update_edge(map_id: str, edge_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.delete("/{map_id}/edges/{edge_id}")
async def delete_edge(map_id: str, edge_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.get("/{map_id}/swimlanes")
async def list_swimlanes(map_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.post("/{map_id}/swimlanes")
async def create_swimlane(map_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.put("/{map_id}/swimlanes/{swimlane_id}")
async def update_swimlane(map_id: str, swimlane_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.delete("/{map_id}/swimlanes/{swimlane_id}")
async def delete_swimlane(map_id: str, swimlane_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.get("/{map_id}/mermaid")
async def export_mermaid(map_id: str, db: AsyncSession = Depends(get_db)):
    pass
