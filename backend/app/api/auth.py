"""Authentication endpoints.

Declared so the API surface is visible in the OpenAPI schema, but not
implemented until Roadmap 03 (#23). They return 501 rather than a bare
`pass`, which FastAPI would serialise as HTTP 200 with a null body — a
stub that lies about succeeding is worse than one that admits it is
missing.
"""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db

router = APIRouter()


@router.post("/register")
async def register(db: AsyncSession = Depends(get_db)):
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 03 (#23)",
    )


@router.post("/login")
async def login(db: AsyncSession = Depends(get_db)):
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 03 (#23)",
    )


@router.post("/refresh")
async def refresh_token():
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 03 (#23)",
    )


@router.get("/oauth/google")
async def oauth_google_login():
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 03 (#23)",
    )


@router.get("/oauth/google/callback")
async def oauth_google_callback():
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 03 (#23)",
    )


@router.get("/oauth/microsoft")
async def oauth_microsoft_login():
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 03 (#23)",
    )


@router.get("/oauth/microsoft/callback")
async def oauth_microsoft_callback():
    raise HTTPException(
        status.HTTP_501_NOT_IMPLEMENTED,
        "Not implemented until Roadmap 03 (#23)",
    )
