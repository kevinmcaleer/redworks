"""Shared API dependencies.

The identity here is deliberately a placeholder. Roadmap 01 ships persistence
without authentication, so every request resolves to the system user seeded by
migration 002. Roadmap 03 (#23) replaces ``get_current_user`` with real session
auth and migrates the seeded ownership to the first registered admin.
"""
import uuid

from fastapi import Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import ProcessMap, User

SYSTEM_USER_ID = uuid.UUID("00000000-0000-0000-0000-000000000002")
SYSTEM_ORG_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")


async def get_current_user(db: AsyncSession = Depends(get_db)) -> User:
    """Return the seeded system user.

    Interim stub — see the module docstring.
    """
    user = await db.get(User, SYSTEM_USER_ID)
    if user is None:
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "System user missing — run `alembic upgrade head` to seed it.",
        )
    return user


async def get_current_organization_id(
    user: User = Depends(get_current_user),
) -> uuid.UUID:
    """Organization every request is scoped to.

    Fixed to the seeded organization until #23 introduces real membership
    lookup, but taking the user as a dependency keeps the call sites correct
    once it does.
    """
    return SYSTEM_ORG_ID


async def get_owned_map(
    map_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
) -> ProcessMap:
    """Fetch a map, 404ing if it is missing or belongs to another org.

    Returning 404 rather than 403 for the cross-org case avoids confirming that
    an id exists to someone who cannot see it.
    """
    process_map = await db.get(ProcessMap, map_id)
    if process_map is None or process_map.organization_id != organization_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Process map not found")
    return process_map
