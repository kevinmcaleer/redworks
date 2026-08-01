from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db

router = APIRouter()


@router.post("/")
async def create_team(db: AsyncSession = Depends(get_db)):
    pass


@router.get("/")
async def list_teams(db: AsyncSession = Depends(get_db)):
    pass


@router.get("/{team_id}")
async def get_team(team_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.put("/{team_id}")
async def update_team(team_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.delete("/{team_id}")
async def delete_team(team_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.get("/{team_id}/members")
async def list_team_members(team_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.post("/{team_id}/members")
async def add_team_member(team_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.delete("/{team_id}/members/{user_id}")
async def remove_team_member(team_id: str, user_id: str, db: AsyncSession = Depends(get_db)):
    pass
