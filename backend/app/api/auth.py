from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db

router = APIRouter()


@router.post("/register")
async def register(db: AsyncSession = Depends(get_db)):
    pass


@router.post("/login")
async def login(db: AsyncSession = Depends(get_db)):
    pass


@router.post("/refresh")
async def refresh_token():
    pass


@router.get("/oauth/google")
async def oauth_google_login():
    pass


@router.get("/oauth/google/callback")
async def oauth_google_callback():
    pass


@router.get("/oauth/microsoft")
async def oauth_microsoft_login():
    pass


@router.get("/oauth/microsoft/callback")
async def oauth_microsoft_callback():
    pass
