"""Spaces: who may see what, and the operations on the shelves themselves.

## The access rule

* Organisation admins see every space.
* A space with **no** effective participant rows is open — visible to the
  whole organisation by role alone. That is what the migration's "General"
  space is, and what the world looked like before spaces existed.
* A space **with** effective rows is visible only to matching subjects: the
  named users, members of the named groups, and whoever the builtin groups
  describe (``all_editors`` — members whose role is editor; ``all_admins`` —
  organisation admins).
* Effective rows are the space's own plus, while ``inherit_permissions`` is
  on, its ancestors' — a department's private area stays private all the way
  down until a child deliberately decides otherwise.

Effective ability is org role ∩ space privilege throughout: a space row never
makes a viewer an editor, and an editor without a row cannot see the space.
"""
import uuid
from collections.abc import Iterable

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    ProcessMap,
    Space,
    SpaceMember,
    roles,
    space_kinds,
)
from app.models.membership import OrganizationMember, TeamMember


class SpaceRefused(Exception):
    """The caller may not do that to this space."""


class SpaceNotEmpty(Exception):
    """Delete refused: the space still holds child spaces or blueprints."""


class SpaceAccess:
    """The caller's standing across every space in the organisation.

    Loaded once per request that needs it — organisations are small, and one
    read of two tables beats a permission query per space per artifact.
    """

    def __init__(
        self,
        membership: OrganizationMember,
        spaces: list[Space],
        members: list[SpaceMember],
        team_ids: set[uuid.UUID],
    ) -> None:
        self.membership = membership
        self.spaces = {space.id: space for space in spaces}
        self.team_ids = team_ids
        self._own_rows: dict[uuid.UUID, list[SpaceMember]] = {}
        for row in members:
            self._own_rows.setdefault(row.space_id, []).append(row)
        self._effective: dict[uuid.UUID, list[SpaceMember]] = {}

    def effective_rows(self, space_id: uuid.UUID) -> list[SpaceMember]:
        if space_id in self._effective:
            return self._effective[space_id]
        space = self.spaces.get(space_id)
        if space is None:
            return []
        rows = list(self._own_rows.get(space_id, []))
        if space.inherit_permissions and space.parent_space_id:
            rows += self.effective_rows(space.parent_space_id)
        self._effective[space_id] = rows
        return rows

    def _matches(self, row: SpaceMember) -> bool:
        if row.user_id is not None:
            return row.user_id == self.membership.user_id
        if row.team_id is not None:
            return row.team_id in self.team_ids
        if row.builtin_group == space_kinds.ALL_EDITORS:
            return self.membership.role == roles.EDITOR
        if row.builtin_group == space_kinds.ALL_ADMINS:
            return self.membership.is_admin
        return False

    def _mine(self, space_id: uuid.UUID) -> list[SpaceMember]:
        return [row for row in self.effective_rows(space_id) if self._matches(row)]

    def can_view(self, space_id: uuid.UUID | None) -> bool:
        if space_id is None or self.membership.is_admin:
            return True
        if space_id not in self.spaces:
            return False
        if not self.effective_rows(space_id):
            return True
        return bool(self._mine(space_id))

    def _privileged(self, space_id: uuid.UUID | None, privilege: str) -> bool:
        """Org role ∩ space privilege, for the write-side privileges."""
        if not self.membership.allows(roles.EDITOR):
            return False
        if space_id is None or self.membership.is_admin:
            return True
        if space_id not in self.spaces:
            return False
        if not self.effective_rows(space_id):
            return True
        return any(getattr(row, privilege) for row in self._mine(space_id))

    def can_blueprint(self, space_id: uuid.UUID | None) -> bool:
        return self._privileged(space_id, "blueprint_processes")

    def can_compose(self, space_id: uuid.UUID | None) -> bool:
        """Compose Decisions — the privilege Roadmap 19 activates."""
        return self._privileged(space_id, "compose_decisions")

    def can_edit_space(self, space_id: uuid.UUID | None) -> bool:
        return self._privileged(space_id, "edit_space")

    def can_manage(self, space_id: uuid.UUID | None) -> bool:
        return self._privileged(space_id, "manage_space")

    def visible_space_ids(self) -> set[uuid.UUID]:
        return {
            space_id for space_id in self.spaces if self.can_view(space_id)
        }


async def access_for(
    db: AsyncSession, membership: OrganizationMember
) -> SpaceAccess:
    spaces = list(
        await db.scalars(
            select(Space).where(Space.organization_id == membership.organization_id)
        )
    )
    members: list[SpaceMember] = []
    if spaces:
        members = list(
            await db.scalars(
                select(SpaceMember).where(
                    SpaceMember.space_id.in_({space.id for space in spaces})
                )
            )
        )
    team_ids = set(
        await db.scalars(
            select(TeamMember.team_id).where(
                TeamMember.user_id == membership.user_id
            )
        )
    )
    return SpaceAccess(membership, spaces, members, team_ids)


# ------------------------------------------------------------------ lookups


async def owned_space(
    db: AsyncSession, organization_id: uuid.UUID, space_id: uuid.UUID
) -> Space | None:
    space = await db.get(Space, space_id)
    if space is None or space.organization_id != organization_id:
        return None
    return space


def subtree_ids(access: SpaceAccess, root_id: uuid.UUID) -> set[uuid.UUID]:
    """A space and everything under it, from the already-loaded tree."""
    children: dict[uuid.UUID | None, list[uuid.UUID]] = {}
    for space in access.spaces.values():
        children.setdefault(space.parent_space_id, []).append(space.id)

    wanted = {root_id}
    frontier = [root_id]
    while frontier:
        current = frontier.pop()
        for child in children.get(current, []):
            if child not in wanted:
                wanted.add(child)
                frontier.append(child)
    return wanted


def in_order(spaces: Iterable[Space]) -> list[Space]:
    """Placed spaces as they were placed, then the rest by name."""
    return sorted(
        spaces,
        key=lambda space: (
            space.position is None,
            space.position or 0,
            space.name.lower(),
        ),
    )


def siblings(access: SpaceAccess, parent_id: uuid.UUID | None) -> list[Space]:
    return in_order(
        space for space in access.spaces.values() if space.parent_space_id == parent_id
    )


def last_position(access: SpaceAccess, parent_id: uuid.UUID | None) -> int | None:
    """The position after the last sibling, or none while they go by name."""
    placed = [
        space.position
        for space in siblings(access, parent_id)
        if space.position is not None
    ]
    return max(placed) + 1 if placed else None


# ---------------------------------------------------------------- space ops


async def reorder(
    db: AsyncSession,
    access: SpaceAccess,
    parent_id: uuid.UUID | None,
    ordered_ids: list[uuid.UUID],
) -> None:
    """Put the named siblings in this order.

    The caller may not see every sibling. One that is not named keeps its
    slot, so nobody disturbs a space they do not know is there.
    """
    if parent_id is not None:
        if not access.can_edit_space(parent_id):
            raise SpaceRefused("You cannot change the order here.")
    elif not access.membership.allows(roles.EDITOR):
        raise SpaceRefused("Only an editor can change the order.")

    named = iter(ordered_ids)
    wanted = set(ordered_ids)
    for position, space in enumerate(siblings(access, parent_id)):
        placed = access.spaces[next(named)] if space.id in wanted else space
        placed.position = position
    await db.flush()


async def create(
    db: AsyncSession,
    access: SpaceAccess,
    *,
    name: str,
    description: str | None,
    parent_space_id: uuid.UUID | None,
) -> Space:
    if parent_space_id is not None:
        if not access.can_edit_space(parent_space_id):
            raise SpaceRefused("You cannot create spaces here.")
    elif not access.membership.allows(roles.EDITOR):
        raise SpaceRefused("Only an editor can create a space.")

    space = Space(
        organization_id=access.membership.organization_id,
        parent_space_id=parent_space_id,
        name=name.strip(),
        description=(description or "").strip() or None,
        position=last_position(access, parent_space_id),
    )
    db.add(space)
    await db.flush()

    # The creator can always come back to what they made — even in a subtree
    # they will otherwise lose sight of when someone narrows the parent.
    db.add(
        SpaceMember(
            space_id=space.id,
            user_id=access.membership.user_id,
            blueprint_processes=True,
            compose_decisions=True,
            edit_space=True,
            manage_space=True,
        )
    )
    await db.flush()
    return space


async def update(
    db: AsyncSession,
    access: SpaceAccess,
    space: Space,
    *,
    name: str | None = None,
    description: str | None = None,
    description_given: bool = False,
    inherit_permissions: bool | None = None,
) -> Space:
    if not access.can_manage(space.id):
        raise SpaceRefused("Managing this space needs the Manage Space privilege.")
    if name is not None and name.strip():
        space.name = name.strip()
    if description_given:
        space.description = (description or "").strip() or None
    if inherit_permissions is not None:
        space.inherit_permissions = inherit_permissions
    await db.flush()
    return space


async def move(
    db: AsyncSession,
    access: SpaceAccess,
    space: Space,
    new_parent_id: uuid.UUID | None,
) -> Space:
    """Re-parent a space — its whole subtree comes with it, by construction."""
    if not access.can_manage(space.id):
        raise SpaceRefused("Moving this space needs the Manage Space privilege.")
    if new_parent_id is not None:
        if new_parent_id in subtree_ids(access, space.id):
            raise SpaceRefused("A space cannot be moved inside itself.")
        if not access.can_edit_space(new_parent_id):
            raise SpaceRefused("You cannot create spaces at the destination.")
    elif not access.membership.allows(roles.EDITOR):
        raise SpaceRefused("Only an editor can move a space to the top level.")

    if new_parent_id != space.parent_space_id:
        space.position = last_position(access, new_parent_id)
    space.parent_space_id = new_parent_id
    await db.flush()
    return space


async def set_archived(
    db: AsyncSession, access: SpaceAccess, space: Space, archived: bool
) -> Space:
    if not access.can_manage(space.id):
        raise SpaceRefused("Archiving this space needs the Manage Space privilege.")
    space.archived = archived
    await db.flush()
    return space


async def remove(db: AsyncSession, access: SpaceAccess, space: Space) -> None:
    """Delete an empty space. Never the work inside one — move that first."""
    if not access.can_manage(space.id):
        raise SpaceRefused("Deleting this space needs the Manage Space privilege.")

    children = await db.scalar(
        select(func.count()).select_from(Space).where(
            Space.parent_space_id == space.id
        )
    )
    blueprints = await db.scalar(
        select(func.count()).select_from(ProcessMap).where(
            ProcessMap.space_id == space.id
        )
    )
    if (children or 0) > 0 or (blueprints or 0) > 0:
        raise SpaceNotEmpty(
            "This space still holds "
            f"{children or 0} child space(s) and {blueprints or 0} blueprint(s). "
            "Move or delete them first."
        )
    await db.delete(space)
    await db.flush()


async def set_members(
    db: AsyncSession,
    access: SpaceAccess,
    space: Space,
    entries: list[dict],
) -> list[SpaceMember]:
    """Replace the space's own participant rows with the given set."""
    if not access.can_manage(space.id):
        raise SpaceRefused("Participants are managed with the Manage Space privilege.")

    existing = list(
        await db.scalars(select(SpaceMember).where(SpaceMember.space_id == space.id))
    )
    for row in existing:
        await db.delete(row)
    await db.flush()

    rows = []
    for entry in entries:
        row = SpaceMember(
            space_id=space.id,
            user_id=entry.get("user_id"),
            team_id=entry.get("team_id"),
            builtin_group=entry.get("builtin_group"),
            blueprint_processes=bool(entry.get("blueprint_processes", True)),
            compose_decisions=bool(entry.get("compose_decisions", False)),
            edit_space=bool(entry.get("edit_space", False)),
            manage_space=bool(entry.get("manage_space", False)),
        )
        db.add(row)
        rows.append(row)
    await db.flush()
    return rows


async def visible_maps(
    db: AsyncSession, membership: OrganizationMember, include_archived: bool = False
) -> list[ProcessMap]:
    """The blueprints this member may know exist, newest first.

    Archived ones are hidden unless asked for. Viewers see only published,
    non-archived blueprints — to a viewer, the rest do not exist at all.
    """
    query = select(ProcessMap).where(
        ProcessMap.organization_id == membership.organization_id
    )
    if membership.role == roles.VIEWER:
        query = query.where(
            ProcessMap.published_snapshot_id.is_not(None),
            ProcessMap.status != "archived",
        )
    elif not include_archived:
        query = query.where(ProcessMap.status != "archived")

    access = await access_for(db, membership)
    rows = await db.scalars(query.order_by(ProcessMap.created_at.desc()))
    return [row for row in rows if access.can_view(row.space_id)]
