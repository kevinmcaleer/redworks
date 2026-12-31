"""Organization membership and invitations.

Invitations reuse the shape of the email tokens in Roadmap 03: an opaque
secret, stored only as a hash, single use, with an expiry. What differs is what
redeeming one does — it creates a membership rather than proving an address.
"""
import logging
import uuid
from datetime import timedelta

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.models import Invitation, Organization, User, roles
from app.models.membership import OrganizationMember
from app.services import auth as auth_service
from app.services import mail, security
from app.services.security import now

logger = logging.getLogger(__name__)
settings = get_settings()

INVITATION_EXPIRY_DAYS = mail.INVITATION_EXPIRY_DAYS


async def current_membership(
    db: AsyncSession, user: User
) -> OrganizationMember | None:
    """The membership a request acts under.

    The organization the user last switched to, or their earliest membership
    when they have never switched or no longer belong to the one they chose.
    """
    return await db.scalar(
        select(OrganizationMember)
        .where(OrganizationMember.user_id == user.id)
        .options(selectinload(OrganizationMember.organization))
        .order_by(
            (OrganizationMember.organization_id == user.current_organization_id)
            .desc()
            .nulls_last(),
            OrganizationMember.created_at,
        )
        .limit(1)
    )


async def list_memberships(db: AsyncSession, user: User) -> list[OrganizationMember]:
    """Every organization a user belongs to, by name."""
    result = await db.scalars(
        select(OrganizationMember)
        .join(OrganizationMember.organization)
        .where(OrganizationMember.user_id == user.id)
        .options(selectinload(OrganizationMember.organization))
        .order_by(Organization.name, Organization.id)
    )
    return list(result)


async def switch(db: AsyncSession, user: User, organization_id: uuid.UUID) -> None:
    """Work in another organization the user belongs to."""
    await get_member(db, organization_id, user.id)
    user.current_organization_id = organization_id
    await db.flush()


async def create(db: AsyncSession, user: User, name: str) -> Organization:
    """Start an organization, administered by whoever made it, and switch to it."""
    organization = await auth_service.create_organization(db, user, name)
    user.current_organization_id = organization.id
    await db.flush()
    return organization


async def list_members(
    db: AsyncSession, organization_id: uuid.UUID
) -> list[OrganizationMember]:
    """Members with their users loaded, oldest first."""
    result = await db.scalars(
        select(OrganizationMember)
        .where(OrganizationMember.organization_id == organization_id)
        .options(selectinload(OrganizationMember.user))
        .order_by(OrganizationMember.created_at)
    )
    return list(result)


async def get_member(
    db: AsyncSession, organization_id: uuid.UUID, user_id: uuid.UUID
) -> OrganizationMember:
    member = await db.scalar(
        select(OrganizationMember)
        .where(
            OrganizationMember.organization_id == organization_id,
            OrganizationMember.user_id == user_id,
        )
        .options(selectinload(OrganizationMember.user))
    )
    if member is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not a member of this organization")
    return member


async def count_admins(db: AsyncSession, organization_id: uuid.UUID) -> int:
    from sqlalchemy import func

    return await db.scalar(
        select(func.count())
        .select_from(OrganizationMember)
        .where(
            OrganizationMember.organization_id == organization_id,
            OrganizationMember.is_admin.is_(True),
        )
    )


async def ensure_not_last_admin(
    db: AsyncSession, member: OrganizationMember
) -> None:
    """Refuse a change that would leave an organization with no administrator.

    Otherwise nobody can invite, change roles, or recover the account — the
    organization becomes permanently unmanageable, with no way back that does
    not involve the database.
    """
    if not member.is_admin:
        return
    if await count_admins(db, member.organization_id) <= 1:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This is the only administrator. Promote someone else first.",
        )


# -------------------------------------------------------------- invitations


async def pending_invitation(
    db: AsyncSession, organization_id: uuid.UUID, email: str
) -> Invitation | None:
    at = now()
    result = await db.scalars(
        select(Invitation).where(
            Invitation.organization_id == organization_id,
            Invitation.email == auth_service.normalise_email(email),
        )
    )
    return next((row for row in result if row.is_pending(at)), None)


async def list_invitations(
    db: AsyncSession, organization_id: uuid.UUID
) -> list[Invitation]:
    result = await db.scalars(
        select(Invitation)
        .where(Invitation.organization_id == organization_id)
        .order_by(Invitation.created_at.desc())
    )
    return list(result)


async def invite(
    db: AsyncSession,
    organization: Organization,
    inviter: User,
    email: str,
    role: str,
    is_admin: bool,
) -> tuple[Invitation, str]:
    """Create an invitation and return it with the raw token.

    Refuses when the address is already a member, and supersedes any earlier
    pending invitation so only the most recent link works.
    """
    address = auth_service.normalise_email(email)

    existing_user = await auth_service.get_user_by_email(db, address)
    if existing_user is not None:
        already = await db.scalar(
            select(OrganizationMember).where(
                OrganizationMember.organization_id == organization.id,
                OrganizationMember.user_id == existing_user.id,
            )
        )
        if already is not None:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "That person is already a member of this organization",
            )

    outstanding = await pending_invitation(db, organization.id, address)
    if outstanding is not None:
        outstanding.revoked_at = now()

    token = security.generate_token()
    invitation = Invitation(
        id=uuid.uuid4(),
        organization_id=organization.id,
        invited_by=inviter.id,
        email=address,
        role=role,
        is_admin=is_admin,
        token_hash=security.hash_token(token),
        expires_at=now() + timedelta(days=INVITATION_EXPIRY_DAYS),
    )
    db.add(invitation)
    await db.flush()

    mail.send_invitation_email(
        address,
        token,
        organization_name=organization.name,
        inviter=inviter.display_name or inviter.email,
    )
    return invitation, token


async def get_invitation_by_token(db: AsyncSession, token: str) -> Invitation | None:
    return await db.scalar(
        select(Invitation)
        .where(Invitation.token_hash == security.hash_token(token))
        .options(selectinload(Invitation.organization))
    )


async def accept_invitation(
    db: AsyncSession, token: str, user: User
) -> OrganizationMember:
    """Redeem an invitation for the signed-in user.

    The invited address must match the account redeeming it. Without that,
    anyone holding a forwarded link could join an organization they were never
    offered — the link is the credential, so it has to be bound to a person.
    """
    invitation = await get_invitation_by_token(db, token)
    if invitation is None or not invitation.is_pending(now()):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "That invitation is invalid, already used, or has expired.",
        )

    if invitation.email != auth_service.normalise_email(user.email):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            f"That invitation was sent to {invitation.email}. "
            "Sign in with that address to accept it.",
        )

    existing = await db.scalar(
        select(OrganizationMember).where(
            OrganizationMember.organization_id == invitation.organization_id,
            OrganizationMember.user_id == user.id,
        )
    )
    if existing is not None:
        invitation.accepted_at = now()
        user.current_organization_id = invitation.organization_id
        await db.flush()
        return existing

    member = OrganizationMember(
        id=uuid.uuid4(),
        organization_id=invitation.organization_id,
        user_id=user.id,
        role=invitation.role,
        is_admin=invitation.is_admin,
    )
    db.add(member)
    invitation.accepted_at = now()
    # Accepting is saying "take me there"; the switcher leads back.
    user.current_organization_id = invitation.organization_id
    await db.flush()

    logger.info(
        "User %s joined organization %s as %s",
        user.id,
        invitation.organization_id,
        invitation.role,
    )
    return member


async def revoke_invitation(db: AsyncSession, invitation: Invitation) -> None:
    if invitation.is_pending(now()):
        invitation.revoked_at = now()
        await db.flush()


def validate_role(role: str) -> str:
    if not roles.is_valid(role):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"Unknown role {role!r}. Expected one of: {', '.join(roles.ROLES)}",
        )
    return role
