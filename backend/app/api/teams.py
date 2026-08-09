"""User groups: teams, reused as the org-level groups spaces are shared with.

Groups exist so access is granted to a *role in the organisation chart*
rather than a list of names that goes stale: grant "Finance" on a space and
every member has access; remove someone from Finance and it is revoked
everywhere at once — which is the acceptance criterion this file exists for.

Curation is admin work; reading is for everyone, because the space-sharing
picker is how groups get used.
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_membership, require_admin
from app.database import get_db
from app.models import Team, User
from app.models.membership import OrganizationMember, TeamMember
from app.schemas.spaces import GroupCreate, GroupMemberRead, GroupRead

router = APIRouter()


async def _group_reads(db: AsyncSession, teams: list[Team]) -> list[GroupRead]:
    counts: dict[uuid.UUID, int] = {}
    if teams:
        counts = {
            team_id: count
            for team_id, count in await db.execute(
                select(TeamMember.team_id, func.count())
                .where(TeamMember.team_id.in_([team.id for team in teams]))
                .group_by(TeamMember.team_id)
            )
        }
    return [
        GroupRead(
            id=team.id,
            name=team.name,
            description=team.description,
            member_count=counts.get(team.id, 0),
        )
        for team in teams
    ]


@router.get("", response_model=list[GroupRead])
async def list_groups(
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> list[GroupRead]:
    teams = list(
        await db.scalars(
            select(Team)
            .where(Team.organization_id == membership.organization_id)
            .order_by(Team.name)
        )
    )
    return await _group_reads(db, teams)


@router.post("", response_model=GroupRead, status_code=status.HTTP_201_CREATED)
async def create_group(
    payload: GroupCreate,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    _admin=Depends(require_admin),
) -> GroupRead:
    team = Team(
        organization_id=membership.organization_id,
        name=payload.name.strip(),
        description=(payload.description or "").strip() or None,
    )
    db.add(team)
    await db.flush()
    return (await _group_reads(db, [team]))[0]


async def _owned_group(
    db: AsyncSession, membership: OrganizationMember, team_id: uuid.UUID
) -> Team:
    team = await db.get(Team, team_id)
    if team is None or team.organization_id != membership.organization_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such group.")
    return team


@router.put("/{team_id}", response_model=GroupRead)
async def update_group(
    team_id: uuid.UUID,
    payload: GroupCreate,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    _admin=Depends(require_admin),
) -> GroupRead:
    team = await _owned_group(db, membership, team_id)
    team.name = payload.name.strip()
    team.description = (payload.description or "").strip() or None
    await db.flush()
    return (await _group_reads(db, [team]))[0]


@router.delete("/{team_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_group(
    team_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    _admin=Depends(require_admin),
) -> Response:
    """Delete a group. Space grants through it die with it — that is the point."""
    team = await _owned_group(db, membership, team_id)
    for member in await db.scalars(
        select(TeamMember).where(TeamMember.team_id == team.id)
    ):
        await db.delete(member)
    await db.delete(team)
    await db.flush()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{team_id}/members", response_model=list[GroupMemberRead])
async def list_group_members(
    team_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> list[GroupMemberRead]:
    team = await _owned_group(db, membership, team_id)
    rows = await db.execute(
        select(User)
        .join(TeamMember, TeamMember.user_id == User.id)
        .where(TeamMember.team_id == team.id)
        .order_by(User.email)
    )
    return [
        GroupMemberRead(
            user_id=user.id, email=user.email, display_name=user.display_name
        )
        for (user,) in rows
    ]


@router.post(
    "/{team_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def add_group_member(
    team_id: uuid.UUID,
    user_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    _admin=Depends(require_admin),
) -> Response:
    team = await _owned_group(db, membership, team_id)
    belongs = await db.scalar(
        select(OrganizationMember).where(
            OrganizationMember.user_id == user_id,
            OrganizationMember.organization_id == membership.organization_id,
        )
    )
    if belongs is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, "That person is not in this organization."
        )

    existing = await db.scalar(
        select(TeamMember).where(
            TeamMember.team_id == team.id, TeamMember.user_id == user_id
        )
    )
    if existing is None:
        db.add(TeamMember(team_id=team.id, user_id=user_id, role="member"))
        await db.flush()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/{team_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def remove_group_member(
    team_id: uuid.UUID,
    user_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    _admin=Depends(require_admin),
) -> Response:
    """Remove someone from a group — revoking, at once, everything it granted."""
    team = await _owned_group(db, membership, team_id)
    row = await db.scalar(
        select(TeamMember).where(
            TeamMember.team_id == team.id, TeamMember.user_id == user_id
        )
    )
    if row is not None:
        await db.delete(row)
        await db.flush()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
