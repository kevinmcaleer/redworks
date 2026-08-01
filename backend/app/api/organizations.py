from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db

router = APIRouter()


@router.post("/")
async def create_organization(db: AsyncSession = Depends(get_db)):
    pass


@router.get("/")
async def list_organizations(db: AsyncSession = Depends(get_db)):
    pass


@router.get("/{org_id}")
async def get_organization(org_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.put("/{org_id}")
async def update_organization(org_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.delete("/{org_id}")
async def delete_organization(org_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.get("/{org_id}/members")
async def list_organization_members(org_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.post("/{org_id}/members")
async def add_organization_member(org_id: str, db: AsyncSession = Depends(get_db)):
    pass


@router.delete("/{org_id}/members/{user_id}")
async def remove_organization_member(org_id: str, user_id: str, db: AsyncSession = Depends(get_db)):
    pass
