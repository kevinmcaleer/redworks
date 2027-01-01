"""The Library over HTTP: spaces, participants, tags, blueprint filing, search.

Every read here is permission-aware by construction: the caller's SpaceAccess
is computed once and everything — the tree, the search results, the bulk
actions — is filtered through it. A 404 for a space the caller cannot see is
deliberate; confirming its existence would be the access rule with a hole.
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.responses import PlainTextResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_membership, get_owned_map, require_editor
from app.database import get_db
from app.models import ProcessMap, Space, Team, User, revision_kinds, roles, space_kinds
from app.models.membership import OrganizationMember
from app.schemas.spaces import (
    BulkMapsAction,
    BulkMapsResult,
    MapCopy,
    MapMove,
    SearchResponse,
    SearchResult,
    SpaceCreate,
    SpaceMemberRead,
    SpaceMembersWrite,
    SpaceMove,
    SpaceRead,
    SpaceUpdate,
    TagsWrite,
)
from app.services import revisions as revisions_service
from app.services import search as search_service
from app.services import snapshots as snapshots_service
from app.services import spaces as spaces_service
from app.services import tags as tags_service

router = APIRouter()
maps_router = APIRouter()
search_router = APIRouter()
tags_router = APIRouter()


async def _access(db, membership) -> spaces_service.SpaceAccess:
    return await spaces_service.access_for(db, membership)


async def _space_or_404(
    db: AsyncSession,
    membership: OrganizationMember,
    access: spaces_service.SpaceAccess,
    space_id: uuid.UUID,
) -> Space:
    space = await spaces_service.owned_space(
        db, membership.organization_id, space_id
    )
    if space is None or not access.can_view(space.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such space.")
    return space


def _refused(refusal: Exception) -> HTTPException:
    return HTTPException(status.HTTP_403_FORBIDDEN, str(refusal))


async def _space_reads(
    db: AsyncSession, access: spaces_service.SpaceAccess, spaces: list[Space]
) -> list[SpaceRead]:
    counts = {
        space_id: count
        for space_id, count in await db.execute(
            select(ProcessMap.space_id, func.count())
            .where(ProcessMap.space_id.in_([space.id for space in spaces] or [uuid.uuid4()]))
            .group_by(ProcessMap.space_id)
        )
    }
    tag_names = await tags_service.tags_for(
        db, tags_service.SPACE, [space.id for space in spaces]
    )
    return [
        SpaceRead(
            id=space.id,
            parent_space_id=space.parent_space_id,
            name=space.name,
            description=space.description,
            inherit_permissions=space.inherit_permissions,
            archived=space.archived,
            blueprint_count=counts.get(space.id, 0),
            tags=tag_names.get(space.id, []),
            can_blueprint=access.can_blueprint(space.id),
            can_edit_space=access.can_edit_space(space.id),
            can_manage=access.can_manage(space.id),
        )
        for space in spaces
    ]


# ------------------------------------------------------------------- spaces


@router.get("", response_model=list[SpaceRead])
async def list_spaces(
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> list[SpaceRead]:
    """The Library tree: every space the caller may see, flat with parents."""
    access = await _access(db, membership)
    visible = spaces_service.in_order(
        space for space in access.spaces.values() if access.can_view(space.id)
    )
    return await _space_reads(db, access, visible)


@router.post("", response_model=SpaceRead, status_code=status.HTTP_201_CREATED)
async def create_space(
    payload: SpaceCreate,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> SpaceRead:
    access = await _access(db, membership)
    if payload.parent_space_id is not None:
        await _space_or_404(db, membership, access, payload.parent_space_id)
    try:
        space = await spaces_service.create(
            db,
            access,
            name=payload.name,
            description=payload.description,
            parent_space_id=payload.parent_space_id,
        )
    except spaces_service.SpaceRefused as refusal:
        raise _refused(refusal) from refusal

    fresh = await _access(db, membership)
    return (await _space_reads(db, fresh, [space]))[0]


@router.put("/{space_id}", response_model=SpaceRead)
async def update_space(
    space_id: uuid.UUID,
    payload: SpaceUpdate,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> SpaceRead:
    access = await _access(db, membership)
    space = await _space_or_404(db, membership, access, space_id)
    try:
        await spaces_service.update(
            db,
            access,
            space,
            name=payload.name,
            description=payload.description,
            description_given="description" in payload.model_fields_set,
            inherit_permissions=payload.inherit_permissions,
        )
    except spaces_service.SpaceRefused as refusal:
        raise _refused(refusal) from refusal
    return (await _space_reads(db, access, [space]))[0]


@router.post("/{space_id}/move", response_model=SpaceRead)
async def move_space(
    space_id: uuid.UUID,
    payload: SpaceMove,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> SpaceRead:
    """Re-parent a space; its whole subtree comes along by construction."""
    access = await _access(db, membership)
    space = await _space_or_404(db, membership, access, space_id)
    if payload.parent_space_id is not None:
        await _space_or_404(db, membership, access, payload.parent_space_id)
    try:
        await spaces_service.move(db, access, space, payload.parent_space_id)
    except spaces_service.SpaceRefused as refusal:
        raise _refused(refusal) from refusal
    return (await _space_reads(db, access, [space]))[0]


@router.post("/{space_id}/copy", response_model=SpaceRead)
async def copy_space(
    space_id: uuid.UUID,
    payload: SpaceMove,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    user: User = Depends(get_current_user),
) -> SpaceRead:
    """Duplicate a space and its contents — subtree, blueprints, properties."""
    access = await _access(db, membership)
    source = await _space_or_404(db, membership, access, space_id)
    if payload.parent_space_id is not None:
        await _space_or_404(db, membership, access, payload.parent_space_id)
        if not access.can_edit_space(payload.parent_space_id):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN, "You cannot create spaces at the destination."
            )
    elif not membership.allows(roles.EDITOR):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an editor can copy a space.")

    async def copy_tree(
        node: Space, parent_id: uuid.UUID | None, position: int | None
    ) -> Space:
        duplicate = Space(
            organization_id=membership.organization_id,
            parent_space_id=parent_id,
            name=node.name if node.id != source.id else f"{node.name} (copy)",
            description=node.description,
            inherit_permissions=node.inherit_permissions,
            position=position,
        )
        db.add(duplicate)
        await db.flush()

        blueprints = await db.scalars(
            select(ProcessMap).where(ProcessMap.space_id == node.id)
        )
        for blueprint in blueprints:
            await snapshots_service.duplicate_map(
                db,
                blueprint,
                name=await snapshots_service.free_name(
                    db, membership.organization_id, blueprint.name
                ),
                space_id=duplicate.id,
                created_by=user.id,
            )

        children = await db.scalars(
            select(Space).where(Space.parent_space_id == node.id)
        )
        for child in children:
            await copy_tree(child, duplicate.id, child.position)
        return duplicate

    copied = await copy_tree(
        source,
        payload.parent_space_id,
        spaces_service.last_position(access, payload.parent_space_id),
    )
    fresh = await _access(db, membership)
    return (await _space_reads(db, fresh, [copied]))[0]


@router.post("/{space_id}/archive", response_model=SpaceRead)
async def archive_space(
    space_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> SpaceRead:
    access = await _access(db, membership)
    space = await _space_or_404(db, membership, access, space_id)
    try:
        await spaces_service.set_archived(db, access, space, True)
    except spaces_service.SpaceRefused as refusal:
        raise _refused(refusal) from refusal
    return (await _space_reads(db, access, [space]))[0]


@router.post("/{space_id}/restore", response_model=SpaceRead)
async def restore_space(
    space_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> SpaceRead:
    access = await _access(db, membership)
    space = await _space_or_404(db, membership, access, space_id)
    try:
        await spaces_service.set_archived(db, access, space, False)
    except spaces_service.SpaceRefused as refusal:
        raise _refused(refusal) from refusal
    return (await _space_reads(db, access, [space]))[0]


@router.delete("/{space_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_space(
    space_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> Response:
    access = await _access(db, membership)
    space = await _space_or_404(db, membership, access, space_id)
    try:
        await spaces_service.remove(db, access, space)
    except spaces_service.SpaceRefused as refusal:
        raise _refused(refusal) from refusal
    except spaces_service.SpaceNotEmpty as full:
        raise HTTPException(status.HTTP_409_CONFLICT, str(full)) from full
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------- participants


async def _member_reads(db: AsyncSession, rows) -> list[SpaceMemberRead]:
    user_ids = [row.user_id for row in rows if row.user_id]
    team_ids = [row.team_id for row in rows if row.team_id]
    users = {}
    teams = {}
    if user_ids:
        users = {
            user.id: user.display_name or user.email
            for user in await db.scalars(select(User).where(User.id.in_(user_ids)))
        }
    if team_ids:
        teams = {
            team.id: team.name
            for team in await db.scalars(select(Team).where(Team.id.in_(team_ids)))
        }
    builtin_labels = {
        space_kinds.ALL_EDITORS: "All editors",
        space_kinds.ALL_ADMINS: "All admins",
    }
    return [
        SpaceMemberRead(
            id=row.id,
            user_id=row.user_id,
            team_id=row.team_id,
            builtin_group=row.builtin_group,
            blueprint_processes=row.blueprint_processes,
            compose_decisions=row.compose_decisions,
            edit_space=row.edit_space,
            manage_space=row.manage_space,
            label=(
                users.get(row.user_id)
                or teams.get(row.team_id)
                or builtin_labels.get(row.builtin_group or "", "")
            ),
        )
        for row in rows
    ]


@router.get("/{space_id}/members", response_model=list[SpaceMemberRead])
async def list_space_members(
    space_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> list[SpaceMemberRead]:
    access = await _access(db, membership)
    space = await _space_or_404(db, membership, access, space_id)
    if not access.can_manage(space.id):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Participants are managed with the Manage Space privilege.",
        )
    return await _member_reads(db, access.effective_rows(space.id))


@router.put("/{space_id}/members", response_model=list[SpaceMemberRead])
async def set_space_members(
    space_id: uuid.UUID,
    payload: SpaceMembersWrite,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> list[SpaceMemberRead]:
    access = await _access(db, membership)
    space = await _space_or_404(db, membership, access, space_id)

    for entry in payload.members:
        if entry.builtin_group and entry.builtin_group not in space_kinds.BUILTIN_GROUPS:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                f"Builtin groups are {', '.join(space_kinds.BUILTIN_GROUPS)}.",
            )
    try:
        rows = await spaces_service.set_members(
            db, access, space, [entry.model_dump() for entry in payload.members]
        )
    except spaces_service.SpaceRefused as refusal:
        raise _refused(refusal) from refusal
    return await _member_reads(db, rows)


# --------------------------------------------------------------------- tags


@router.put("/{space_id}/tags", response_model=list[str])
async def tag_space(
    space_id: uuid.UUID,
    payload: TagsWrite,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    _editor=Depends(require_editor),
) -> list[str]:
    access = await _access(db, membership)
    space = await _space_or_404(db, membership, access, space_id)
    tags = await tags_service.set_tags(
        db, membership.organization_id, tags_service.SPACE, space.id, payload.names
    )
    return [tag.name for tag in tags]


@maps_router.put("/{map_id}/tags", response_model=list[str])
async def tag_map(
    payload: TagsWrite,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    _editor=Depends(require_editor),
) -> list[str]:
    tags = await tags_service.set_tags(
        db,
        membership.organization_id,
        tags_service.MAP,
        process_map.id,
        payload.names,
    )
    return [tag.name for tag in tags]


@tags_router.get("", response_model=list[str])
async def suggest_tags(
    q: str = Query(default="", max_length=50),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> list[str]:
    """Type-ahead reuse: the tags the organisation already files under."""
    return [
        tag.name
        for tag in await tags_service.suggest(db, membership.organization_id, q)
    ]


# ---------------------------------------------------------- blueprint filing


@maps_router.post("/{map_id}/move", response_model=None, status_code=status.HTTP_204_NO_CONTENT)
async def move_map(
    payload: MapMove,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    user: User = Depends(get_current_user),
) -> Response:
    access = await _access(db, membership)
    if not access.can_blueprint(process_map.space_id) or not access.can_blueprint(
        payload.space_id
    ):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Moving a blueprint needs the Blueprint Processes privilege on both spaces.",
        )
    if payload.space_id is not None:
        await _space_or_404(db, membership, access, payload.space_id)

    process_map.space_id = payload.space_id
    await db.flush()
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.MAP_UPDATED,
        detail="Moved to another space",
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@maps_router.post("/{map_id}/copy", status_code=status.HTTP_201_CREATED)
async def copy_map(
    payload: MapCopy,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    user: User = Depends(get_current_user),
) -> dict:
    access = await _access(db, membership)
    destination = payload.space_id if payload.space_id else process_map.space_id
    if not access.can_blueprint(destination):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Copying here needs the Blueprint Processes privilege.",
        )

    name = payload.name or await snapshots_service.free_name(
        db, membership.organization_id, process_map.name
    )
    copy = await snapshots_service.duplicate_map(
        db, process_map, name=name, space_id=destination, created_by=user.id
    )
    return {"id": str(copy.id), "name": copy.name}


@maps_router.post("/bulk", response_model=BulkMapsResult)
async def bulk_maps(
    payload: BulkMapsAction,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    user: User = Depends(get_current_user),
) -> BulkMapsResult:
    """Blueworks' multi-select set: Move, Copy, Archive, Publish current version.

    Per-map refusals rather than all-or-nothing: a bulk action over twenty
    blueprints should do the nineteen it may and say which one it may not.
    """
    if payload.action not in ("move", "copy", "archive", "publish_current"):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "The bulk actions are move, copy, archive, publish_current.",
        )

    access = await _access(db, membership)
    done = 0
    refused: list[str] = []

    for map_id in payload.map_ids:
        process_map = await db.get(ProcessMap, map_id)
        if (
            process_map is None
            or process_map.organization_id != membership.organization_id
            or not access.can_view(process_map.space_id)
        ):
            refused.append(f"{map_id}: not found")
            continue
        if not access.can_blueprint(process_map.space_id):
            refused.append(f"{process_map.name}: no blueprint privilege")
            continue

        if payload.action == "move":
            if not access.can_blueprint(payload.space_id):
                refused.append(f"{process_map.name}: no privilege at destination")
                continue
            process_map.space_id = payload.space_id
        elif payload.action == "copy":
            destination = payload.space_id or process_map.space_id
            if not access.can_blueprint(destination):
                refused.append(f"{process_map.name}: no privilege at destination")
                continue
            await snapshots_service.duplicate_map(
                db,
                process_map,
                name=await snapshots_service.free_name(
                    db, membership.organization_id, process_map.name
                ),
                space_id=destination,
                created_by=user.id,
            )
        elif payload.action == "archive":
            process_map.status = "archived"
        elif payload.action == "publish_current":
            snapshot = await snapshots_service.create(
                db, process_map, "Published via bulk action", user
            )
            await snapshots_service.publish(db, process_map, snapshot)

        done += 1
        await revisions_service.record(
            db, process_map.id, user, revision_kinds.MAP_UPDATED,
            detail=f"Bulk {payload.action.replace('_', ' ')}",
        )

    await db.flush()
    return BulkMapsResult(done=done, refused=refused)


# ------------------------------------------------------------------- search


@search_router.get("", response_model=None)
async def global_search(
    q: str = Query(min_length=1, max_length=255),
    types: str | None = Query(default=None, description="blueprint,space"),
    space_id: uuid.UUID | None = None,
    include_subspaces: bool = True,
    map_status: str | None = Query(default=None, alias="status"),
    published: bool | None = None,
    format: str = Query(default="json"),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
):
    """Account-wide search, filtered to what the caller may see."""
    access = await _access(db, membership)
    results = await search_service.search(
        db,
        access,
        q,
        types=set(types.split(",")) if types else None,
        space_id=space_id,
        include_subspaces=include_subspaces,
        status=map_status,
        published=published,
    )

    if format == "csv":
        return PlainTextResponse(
            search_service.as_csv(results),
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="search.csv"'},
        )

    return SearchResponse(
        results=[SearchResult(**entry) for entry in results], total=len(results)
    )
