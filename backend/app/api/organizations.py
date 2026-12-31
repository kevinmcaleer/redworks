"""Organization membership, roles and invitations.

Everything that changes membership requires `is_admin`; everything that reads
it requires only membership. Roles are org-wide here — space-level permissions
arrive in Roadmap 14 (#34).
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_membership, get_verified_user, require_admin
from app.database import get_db
from app.models import Invitation, Organization, User
from app.models.membership import OrganizationMember
from app.schemas.auth import MessageResponse
from app.schemas.organization import (
    AcceptInviteRequest,
    InvitationPreview,
    InvitationRead,
    InviteRequest,
    MemberRead,
    MemberUpdate,
    OrganizationChoice,
    OrganizationCreate,
    OrganizationRead,
    OrganizationSwitch,
    OrganizationUpdate,
)
from app.services import organizations as org_service
from app.services.security import now

router = APIRouter()


def _member_read(member: OrganizationMember) -> MemberRead:
    return MemberRead(
        user_id=member.user_id,
        email=member.user.email,
        display_name=member.user.display_name,
        role=member.role,
        is_admin=member.is_admin,
        is_active=member.user.is_active,
        email_verified=member.user.is_verified,
        joined_at=member.created_at,
    )


def _invitation_read(invitation: Invitation) -> InvitationRead:
    return InvitationRead(
        id=invitation.id,
        email=invitation.email,
        role=invitation.role,
        is_admin=invitation.is_admin,
        status=invitation.status(now()),
        invited_by=invitation.invited_by,
        expires_at=invitation.expires_at,
        created_at=invitation.created_at,
    )


async def _current_org(db: AsyncSession, membership: OrganizationMember) -> Organization:
    org = await db.get(Organization, membership.organization_id)
    if org is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Organization not found")
    return org


# ------------------------------------------------------------ organization


@router.get("", response_model=list[OrganizationChoice])
async def list_my_organizations(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    current: OrganizationMember = Depends(get_membership),
) -> list[OrganizationChoice]:
    return [
        OrganizationChoice(
            id=member.organization_id,
            name=member.organization.name,
            role=member.role,
            is_admin=member.is_admin,
            is_current=member.organization_id == current.organization_id,
        )
        for member in await org_service.list_memberships(db, user)
    ]


@router.post("", response_model=OrganizationRead, status_code=status.HTTP_201_CREATED)
async def create_organization(
    payload: OrganizationCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_verified_user),
) -> Organization:
    return await org_service.create(db, user, payload.name.strip())


@router.post("/switch", status_code=status.HTTP_204_NO_CONTENT)
async def switch_organization(
    payload: OrganizationSwitch,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    await org_service.switch(db, user, payload.organization_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/current", response_model=OrganizationRead)
async def read_current_organization(
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> Organization:
    return await _current_org(db, membership)


@router.put("/current", response_model=OrganizationRead)
async def update_current_organization(
    payload: OrganizationUpdate,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(require_admin),
) -> Organization:
    org = await _current_org(db, membership)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(org, field, value)
    await db.flush()
    await db.refresh(org)
    return org


# ----------------------------------------------------------------- members


@router.get("/current/members", response_model=list[MemberRead])
async def list_members(
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> list[MemberRead]:
    """Any member may see who else is in the organization."""
    members = await org_service.list_members(db, membership.organization_id)
    return [_member_read(m) for m in members]


@router.put("/current/members/{user_id}", response_model=MemberRead)
async def update_member(
    user_id: uuid.UUID,
    payload: MemberUpdate,
    db: AsyncSession = Depends(get_db),
    admin: OrganizationMember = Depends(require_admin),
) -> MemberRead:
    """Change a member's role, admin flag, or whether their account is active."""
    member = await org_service.get_member(db, admin.organization_id, user_id)
    changes = payload.model_dump(exclude_unset=True)

    # Demoting or deactivating the last administrator would leave the
    # organization unmanageable.
    losing_admin = changes.get("is_admin") is False
    being_deactivated = changes.get("is_active") is False
    if losing_admin or being_deactivated:
        await org_service.ensure_not_last_admin(db, member)

    if "role" in changes:
        member.role = org_service.validate_role(changes["role"])
    if "is_admin" in changes:
        member.is_admin = changes["is_admin"]
    if "is_active" in changes:
        # Deactivation lives on the user, not the membership — it stops them
        # signing in at all, which is what an administrator means by it.
        member.user.is_active = changes["is_active"]

    await db.flush()
    await db.refresh(member)
    await db.refresh(member.user)
    return _member_read(member)


@router.delete(
    "/current/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def remove_member(
    user_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    admin: OrganizationMember = Depends(require_admin),
) -> Response:
    """Remove someone from the organization, leaving their account intact."""
    member = await org_service.get_member(db, admin.organization_id, user_id)
    await org_service.ensure_not_last_admin(db, member)
    await db.delete(member)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------- invitations


@router.get("/current/invitations", response_model=list[InvitationRead])
async def list_invitations(
    db: AsyncSession = Depends(get_db),
    admin: OrganizationMember = Depends(require_admin),
) -> list[InvitationRead]:
    invitations = await org_service.list_invitations(db, admin.organization_id)
    return [_invitation_read(i) for i in invitations]


@router.post(
    "/current/invitations",
    response_model=InvitationRead,
    status_code=status.HTTP_201_CREATED,
)
async def create_invitation(
    payload: InviteRequest,
    db: AsyncSession = Depends(get_db),
    admin: OrganizationMember = Depends(require_admin),
    user: User = Depends(get_current_user),
) -> InvitationRead:
    org = await _current_org(db, admin)
    invitation, _ = await org_service.invite(
        db,
        organization=org,
        inviter=user,
        email=payload.email,
        role=org_service.validate_role(payload.role),
        is_admin=payload.is_admin,
    )
    return _invitation_read(invitation)


@router.delete(
    "/current/invitations/{invitation_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def revoke_invitation(
    invitation_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    admin: OrganizationMember = Depends(require_admin),
) -> Response:
    invitation = await db.get(Invitation, invitation_id)
    if invitation is None or invitation.organization_id != admin.organization_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invitation not found")

    await org_service.revoke_invitation(db, invitation)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --------------------------------------------- accepting, as the invitee


@router.get("/invitations/preview", response_model=InvitationPreview)
async def preview_invitation(
    token: str, db: AsyncSession = Depends(get_db)
) -> InvitationPreview:
    """What the accept page shows before signing in.

    Reachable without a session, because the invitee may not have an account
    yet. It reveals only the organization's name and the invited address —
    holding a link should not expose a membership list.
    """
    invitation = await org_service.get_invitation_by_token(db, token)
    if invitation is None:
        return InvitationPreview(
            organization_name="", email="", role="", valid=False
        )

    return InvitationPreview(
        organization_name=invitation.organization.name,
        email=invitation.email,
        role=invitation.role,
        valid=invitation.is_pending(now()),
    )


@router.post("/invitations/accept", response_model=MessageResponse)
async def accept_invitation(
    payload: AcceptInviteRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> MessageResponse:
    """Join the organization the invitation names.

    Requires a session: the invitation is bound to an address, so the account
    accepting it has to be that address.
    """
    member = await org_service.accept_invitation(db, payload.token, user)
    org = await db.get(Organization, member.organization_id)
    return MessageResponse(message=f"You have joined {org.name}")
