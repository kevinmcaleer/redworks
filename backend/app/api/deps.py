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
from app.models import ProcessMap, Session, User, roles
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
    token = request.cookies.get(settings.session_cookie_name)
    if not token:
        raise CREDENTIALS_ERROR

    # Checked after establishing that there *is* a session. A forged
    # cross-origin request always carries one — the browser attaches cookies
    # automatically, which is the whole basis of CSRF — so it still lands here
    # and is rejected. Checking first only meant an unauthenticated caller got
    # a confusing CSRF error instead of "not authenticated".
    if request.method not in SAFE_METHODS and not csrf_token_matches(request):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Missing or invalid CSRF token"
        )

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
            "Use Resend link at the top of the page if you need a new one.",
        )
    return user


async def get_membership(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> OrganizationMember:
    """The caller's membership — their organization *and* their role in it.

    Resolved once and reused, because every authorisation question needs both
    halves: which organization the request is scoped to, and what the caller
    may do inside it.

    A user belongs to exactly one organization until Roadmap 14 (#34) adds
    spaces and switching, so the earliest membership is the answer.
    """
    membership = await db.scalar(
        select(OrganizationMember)
        .where(OrganizationMember.user_id == user.id)
        .order_by(OrganizationMember.created_at)
        .limit(1)
    )
    if membership is None:
        # Every user gets a membership at registration; a missing one means
        # data was created out of band.
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "This account does not belong to an organization",
        )
    return membership


async def get_current_organization_id(
    membership: OrganizationMember = Depends(get_membership),
) -> uuid.UUID:
    """The organization a request is scoped to."""
    return membership.organization_id


def require_role(required: str):
    """A dependency that refuses callers below `required`.

    Roles are checked here rather than inside handlers so a new endpoint has
    to state its level explicitly — forgetting shows up as a route with no
    role dependency, not as a silent hole.
    """

    async def dependency(
        membership: OrganizationMember = Depends(get_membership),
        user: User = Depends(get_verified_user),
    ) -> OrganizationMember:
        if not membership.allows(required):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                f"Your role ({membership.role}) cannot do that. "
                f"This needs at least {required} access.",
            )
        return membership

    return dependency


async def require_admin(
    membership: OrganizationMember = Depends(get_membership),
    user: User = Depends(get_verified_user),
) -> OrganizationMember:
    """Administering the organization: members, roles, invitations."""
    if not membership.is_admin:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Only an organization administrator can do that",
        )
    return membership


# Named dependencies for the two content tiers, so routes read as intent.
require_editor = require_role(roles.EDITOR)
require_contributor = require_role(roles.CONTRIBUTOR)


async def get_owned_map(
    map_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> ProcessMap:
    """Fetch a map, 404ing if it is missing or belongs to another org.

    Returning 404 rather than 403 for the cross-org case avoids confirming that
    an id exists to someone who cannot see it. The same 404 answers a viewer
    asking about a never-published or archived blueprint: to a viewer those do
    not exist, and this dependency is the one place that rule can hold for
    every map-scoped route at once.
    """
    process_map = await db.get(ProcessMap, map_id)
    if process_map is None or process_map.organization_id != membership.organization_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Process map not found")

    if membership.role == roles.VIEWER and (
        process_map.published_snapshot_id is None
        or process_map.status == "archived"
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Process map not found")

    # Space access (Roadmap 14): a blueprint in a space the caller cannot see
    # does not exist for them — the same 404 as any other invisibility.
    if process_map.space_id is not None:
        from app.services import spaces as spaces_service

        access = await spaces_service.access_for(db, membership)
        if not access.can_view(process_map.space_id):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Process map not found")

    return process_map


async def get_writable_map(
    process_map: ProcessMap = Depends(get_owned_map),
    membership: OrganizationMember = Depends(require_editor),
    db: AsyncSession = Depends(get_db),
) -> ProcessMap:
    """A map the caller may change: owned by their org, and they are an editor.

    A viewer or contributor reaching this gets 403, not 404 — they can see the
    map, so pretending it does not exist would be confusing rather than
    protective. Since Roadmap 14, the map's space must also grant the
    Blueprint Processes privilege: effective ability is org role ∩ space
    privilege.
    """
    if process_map.space_id is not None:
        from app.services import spaces as spaces_service

        access = await spaces_service.access_for(db, membership)
        # Which privilege applies is the artifact's kind: blueprints are
        # edited with Blueprint Processes, decisions with Compose Decisions.
        if process_map.artifact_type == "decision":
            if not access.can_compose(process_map.space_id):
                raise HTTPException(
                    status.HTTP_403_FORBIDDEN,
                    "Editing decisions here needs the Compose Decisions privilege.",
                )
        elif not access.can_blueprint(process_map.space_id):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                "Editing here needs the Blueprint Processes privilege on this space.",
            )
    return process_map


__all__ = [
    "SYSTEM_ORG_ID",
    "SYSTEM_USER_ID",
    "get_current_organization_id",
    "get_current_user",
    "get_membership",
    "get_owned_map",
    "get_verified_user",
    "get_writable_map",
    "require_admin",
    "require_contributor",
    "require_editor",
    "require_role",
]
