"""Shared API dependencies.

Identity comes from the httpOnly access-token cookie set at sign-in. Roadmap 01
resolved every request to a seeded placeholder user; that stub is gone and the
placeholder is claimed by the first person to register (see
``app.services.auth.claim_seeded_data``).
"""
import uuid

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db
from app.models import ProcessMap, Session, User
from app.models.membership import OrganizationMember
from app.services import security
from app.services.auth import SYSTEM_ORG_ID, SYSTEM_USER_ID
from app.services.cookies import csrf_token_matches
from app.services.security import now

settings = get_settings()

# Requests that cannot change anything do not need a CSRF token.
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS", "TRACE"})

CREDENTIALS_ERROR = HTTPException(
    status.HTTP_401_UNAUTHORIZED,
    "Not authenticated",
    headers={"WWW-Authenticate": "Cookie"},
)


async def get_current_user(
    request: Request, db: AsyncSession = Depends(get_db)
) -> User:
    """Resolve the signed-in user, or 401.

    Every mutating request must also carry a CSRF token matching its cookie —
    checked here rather than in middleware so it applies exactly to the routes
    that require a user, and cannot be forgotten on a new endpoint.
    """
    if request.method not in SAFE_METHODS and not csrf_token_matches(request):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Missing or invalid CSRF token"
        )

    token = request.cookies.get(settings.session_cookie_name)
    if not token:
        raise CREDENTIALS_ERROR

    claims = security.decode_access_token(token)
    if claims is None:
        raise CREDENTIALS_ERROR

    try:
        user_id = uuid.UUID(claims["sub"])
        session_id = uuid.UUID(claims["sid"])
    except (ValueError, KeyError, TypeError):
        raise CREDENTIALS_ERROR

    # The session is checked as well as the signature so that signing out
    # invalidates an access token that has not yet expired.
    session = await db.get(Session, session_id)
    if session is None or session.user_id != user_id or not session.is_usable(now()):
        raise CREDENTIALS_ERROR

    user = await db.get(User, user_id)
    if user is None or not user.is_active:
        raise CREDENTIALS_ERROR

    return user


async def get_verified_user(user: User = Depends(get_current_user)) -> User:
    """A user who has confirmed their address.

    Policy: an unverified account may sign in and read, but not create or
    change anything. That gives verification teeth without locking someone out
    of an account they just made. Disable with ``REQUIRE_EMAIL_VERIFICATION=false``
    for a local instance with no mail path.
    """
    if settings.require_email_verification and not user.is_verified:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Confirm your email address before making changes. "
            "Request a new link from your account page.",
        )
    return user


async def get_current_organization_id(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> uuid.UUID:
    """The organization a request is scoped to.

    A user belongs to exactly one organization until Roadmap 04 (#24) adds
    multi-org membership and switching, so the first membership is the answer.
    """
    org_id = await db.scalar(
        select(OrganizationMember.organization_id)
        .where(OrganizationMember.user_id == user.id)
        .order_by(OrganizationMember.created_at)
        .limit(1)
    )
    if org_id is None:
        # Every user gets a membership at registration; a missing one means
        # data was created out of band.
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "This account does not belong to an organization",
        )
    return org_id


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


async def get_writable_map(
    process_map: ProcessMap = Depends(get_owned_map),
    user: User = Depends(get_verified_user),
) -> ProcessMap:
    """A map the caller may change — same as above, plus the verification gate."""
    return process_map


__all__ = [
    "SYSTEM_ORG_ID",
    "SYSTEM_USER_ID",
    "get_current_organization_id",
    "get_current_user",
    "get_owned_map",
    "get_verified_user",
    "get_writable_map",
]
