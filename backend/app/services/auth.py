"""Account and session lifecycle.

The endpoints in ``app.api.auth`` are thin: they translate HTTP to these calls
and set cookies. The rules about what may happen live here.
"""
import logging
import re
import secrets
import uuid
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models import roles
from app.models import (
    EmailToken,
    ImprovementArea,
    Organization,
    ProcessMap,
    Session,
    User,
)
from app.models.email_token import RESET_PASSWORD, VERIFY_EMAIL
from app.models.membership import OrganizationMember
from app.services import security
from app.services.security import now

logger = logging.getLogger(__name__)
settings = get_settings()

SYSTEM_USER_ID = uuid.UUID("00000000-0000-0000-0000-000000000002")
SYSTEM_ORG_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")


def normalise_email(email: str) -> str:
    return email.strip().lower()


async def get_user_by_email(db: AsyncSession, email: str) -> User | None:
    return await db.scalar(select(User).where(User.email == normalise_email(email)))


# ------------------------------------------------------------------ accounts


async def create_user(
    db: AsyncSession,
    email: str,
    password: str | None,
    display_name: str | None,
    email_verified: bool = False,
) -> User:
    user = User(
        id=uuid.uuid4(),
        email=normalise_email(email),
        password_hash=security.hash_password(password) if password else None,
        display_name=display_name,
        email_verified_at=now() if email_verified else None,
    )
    db.add(user)
    await db.flush()

    claimed = await claim_seeded_data(db, user)
    if not claimed and not await has_pending_invitation(db, user.email):
        # Somebody registering because they were invited is joining an existing
        # organization, not starting one. Giving them a personal organization
        # too would make it their *earliest* membership — and therefore the one
        # every request resolves to — so accepting the invitation would appear
        # to work while changing nothing they can see.
        await create_personal_organization(db, user)
    return user


async def has_pending_invitation(db: AsyncSession, email: str) -> bool:
    from app.models import Invitation

    at = now()
    result = await db.scalars(
        select(Invitation).where(Invitation.email == normalise_email(email))
    )
    return any(row.is_pending(at) for row in result)


async def create_personal_organization(db: AsyncSession, user: User) -> Organization:
    """Give a new user somewhere to put their work.

    Every request is scoped to an organization, so an account without one
    cannot do anything. Roadmap 04 (#24) adds invitations, roles and switching
    on top of this; a personal organization is the minimum that makes an
    account usable at all.
    """
    mailbox = user.email.split("@")[0]
    name = f"{user.display_name or mailbox}'s organization"[:255]
    return await create_organization(db, user, name, slug_base=mailbox)


async def create_organization(
    db: AsyncSession, user: User, name: str, slug_base: str | None = None
) -> Organization:
    """An organization with one member, its administrator."""
    org = Organization(
        id=uuid.uuid4(),
        name=name,
        slug=await _unique_slug(db, slug_base or name),
    )
    db.add(org)
    await db.flush()

    db.add(
        OrganizationMember(
            id=uuid.uuid4(),
            organization_id=org.id,
            user_id=user.id,
            role=roles.EDITOR,
            is_admin=True,
        )
    )
    await db.flush()
    return org


async def _unique_slug(db: AsyncSession, base: str) -> str:
    """A URL-safe slug that is not already taken."""
    cleaned = re.sub(r"[^a-z0-9-]+", "-", base.lower()).strip("-") or "org"
    cleaned = cleaned[:80]

    candidate = cleaned
    while await db.scalar(select(Organization.id).where(Organization.slug == candidate)):
        candidate = f"{cleaned}-{secrets.token_hex(3)}"
    return candidate


async def claim_seeded_data(db: AsyncSession, user: User) -> bool:
    """Hand the placeholder identity's data to the first real user.

    Migration 002 seeded a system user and organization so Roadmap 01 could
    persist maps before authentication existed. The first person to register
    inherits that work and becomes owner of the seeded organization; the
    placeholder is then deleted, cascading its sessions and tokens.

    Returns whether anything was claimed. A no-op on every later registration.
    """
    system_user = await db.get(User, SYSTEM_USER_ID)
    if system_user is None or user.id == SYSTEM_USER_ID:
        return False

    await db.execute(
        update(ProcessMap)
        .where(ProcessMap.created_by == SYSTEM_USER_ID)
        .values(created_by=user.id)
    )
    await db.execute(
        update(ImprovementArea)
        .where(ImprovementArea.created_by == SYSTEM_USER_ID)
        .values(created_by=user.id)
    )

    # Take over the seeded membership rather than adding a second one; the
    # table has a unique constraint on (organization_id, user_id). If the row
    # is missing, create it — claiming the organization without a membership
    # would leave the account unable to reach anything it just inherited.
    result = await db.execute(
        update(OrganizationMember)
        .where(
            OrganizationMember.user_id == SYSTEM_USER_ID,
            OrganizationMember.organization_id == SYSTEM_ORG_ID,
        )
        .values(user_id=user.id, role=roles.EDITOR, is_admin=True)
    )
    if result.rowcount == 0:
        db.add(
            OrganizationMember(
                id=uuid.uuid4(),
                organization_id=SYSTEM_ORG_ID,
                user_id=user.id,
                role=roles.EDITOR,
                is_admin=True,
            )
        )
    await db.flush()

    await db.delete(system_user)
    await db.flush()

    logger.info("User %s claimed the seeded organization and its data", user.id)
    return True


# ------------------------------------------------------------------ sessions


async def create_session(
    db: AsyncSession,
    user: User,
    user_agent: str | None = None,
    ip_address: str | None = None,
) -> tuple[Session, str]:
    """Open a session, returning it with the raw refresh token.

    The raw token is returned once and never stored; only its hash is kept.
    """
    token = security.generate_token()
    session = Session(
        id=uuid.uuid4(),
        user_id=user.id,
        refresh_token_hash=security.hash_token(token),
        expires_at=now() + timedelta(days=settings.refresh_expiration_days),
        user_agent=(user_agent or "")[:500] or None,
        ip_address=ip_address,
    )
    db.add(session)
    await db.flush()
    return session, token


async def get_session_by_token(db: AsyncSession, token: str) -> Session | None:
    return await db.scalar(
        select(Session).where(Session.refresh_token_hash == security.hash_token(token))
    )


async def rotate_session(
    db: AsyncSession, session: Session
) -> tuple[Session, str] | None:
    """Issue a new refresh token for a session, invalidating the old one.

    Rotation means a stolen refresh token is usable at most once before the
    legitimate client's next refresh renders it useless.
    """
    at = now()
    if not session.is_usable(at):
        return None

    token = security.generate_token()
    session.refresh_token_hash = security.hash_token(token)
    session.last_used_at = at
    await db.flush()
    return session, token


async def revoke_session(db: AsyncSession, session: Session) -> None:
    if session.revoked_at is None:
        session.revoked_at = now()
        await db.flush()


async def revoke_all_sessions(db: AsyncSession, user_id: uuid.UUID) -> None:
    """Used when a password changes — every other device must sign in again."""
    await db.execute(
        update(Session)
        .where(Session.user_id == user_id, Session.revoked_at.is_(None))
        .values(revoked_at=now())
    )
    await db.flush()


# ------------------------------------------------------------- email tokens


async def issue_email_token(
    db: AsyncSession, user: User, purpose: str
) -> str:
    """Create a single-use token, superseding any outstanding one.

    Superseding matters for password reset: requesting a new link should make
    the previous one dead, so an intercepted older email is worthless.
    """
    await db.execute(
        update(EmailToken)
        .where(
            EmailToken.user_id == user.id,
            EmailToken.purpose == purpose,
            EmailToken.used_at.is_(None),
        )
        .values(used_at=now())
    )

    hours = (
        settings.email_verification_expiry_hours
        if purpose == VERIFY_EMAIL
        else settings.password_reset_expiry_hours
    )
    token = security.generate_token()
    db.add(
        EmailToken(
            id=uuid.uuid4(),
            user_id=user.id,
            purpose=purpose,
            token_hash=security.hash_token(token),
            expires_at=now() + timedelta(hours=hours),
        )
    )
    await db.flush()
    return token


async def redeem_email_token(
    db: AsyncSession, token: str, purpose: str
) -> User | None:
    """Consume a token and return its user, or None if it is not redeemable.

    Checking ``purpose`` here is what stops a verification link being replayed
    against the password-reset endpoint.
    """
    row = await db.scalar(
        select(EmailToken).where(
            EmailToken.token_hash == security.hash_token(token),
            EmailToken.purpose == purpose,
        )
    )
    if row is None or not row.is_usable(now()):
        return None

    row.used_at = now()
    await db.flush()
    return await db.get(User, row.user_id)


async def verify_email(db: AsyncSession, token: str) -> User | None:
    user = await redeem_email_token(db, token, VERIFY_EMAIL)
    if user is None:
        return None
    if user.email_verified_at is None:
        user.email_verified_at = now()
        await db.flush()
    return user


async def reset_password(db: AsyncSession, token: str, password: str) -> User | None:
    user = await redeem_email_token(db, token, RESET_PASSWORD)
    if user is None:
        return None

    user.password_hash = security.hash_password(password)
    # Completing a reset proves control of the address.
    if user.email_verified_at is None:
        user.email_verified_at = now()
    user.locked_until = None
    await db.flush()

    # Whoever prompted the reset may have been in an active session.
    await revoke_all_sessions(db, user.id)
    return user
