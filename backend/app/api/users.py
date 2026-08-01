from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db

router = APIRouter()


@router.get("/me")
async def get_current_user(db: AsyncSession = Depends(get_db)):
    pass


@router.put("/me")
async def update_current_user(db: AsyncSession = Depends(get_db)):
    pass
