"""Organization management endpoints.

Declared so the API surface is visible in the OpenAPI schema, but not
implemented until Roadmap 04 (#24). They return 501 rather than a bare
`pass`, which FastAPI would serialise as HTTP 200 with a null body — a
stub that lies about succeeding is worse than one that admits it is
missing.
"""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db

router = APIRouter()


@router.post("")
async def create_organization(db: AsyncSession = Depends(get_db)):
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 04 (#24)",
    )


@router.get("")
async def list_organizations(db: AsyncSession = Depends(get_db)):
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 04 (#24)",
    )


@router.get("/{org_id}")
async def get_organization(org_id: str, db: AsyncSession = Depends(get_db)):
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 04 (#24)",
    )


@router.put("/{org_id}")
async def update_organization(org_id: str, db: AsyncSession = Depends(get_db)):
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 04 (#24)",
    )


@router.delete("/{org_id}")
async def delete_organization(org_id: str, db: AsyncSession = Depends(get_db)):
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 04 (#24)",
    )


@router.get("/{org_id}/members")
async def list_organization_members(org_id: str, db: AsyncSession = Depends(get_db)):
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 04 (#24)",
    )


@router.post("/{org_id}/members")
async def add_organization_member(org_id: str, db: AsyncSession = Depends(get_db)):
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 04 (#24)",
    )


@router.delete("/{org_id}/members/{user_id}")
async def remove_organization_member(org_id: str, user_id: str, db: AsyncSession = Depends(get_db)):
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 04 (#24)",
    )
