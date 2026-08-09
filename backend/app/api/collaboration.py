"""The social layer over HTTP: comments, follows, notifications, the stream.

Commenting is the contributor tier's whole point — "can comment and edit
element details, but not the diagram" — so comment writes require contributor
rather than editor. Everything else here is per-user state, and reads are
whatever the caller's space access already says they may see.
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    get_current_user,
    get_membership,
    get_owned_map,
    require_contributor,
)
from app.database import get_db
from app.models import Comment, Node, ProcessMap, User, revision_kinds
from app.models.membership import OrganizationMember
from app.schemas.collaboration import (
    CommentCreate,
    CommentEdit,
    CommentRead,
    CommentsPage,
    FollowRead,
    FollowWrite,
    NotificationRead,
    NotificationsMarkRead,
    NotificationsPage,
    StreamEntry,
    StreamPage,
)
from app.services import collaboration as collab
from app.services import details as details_service
from app.services import revisions as revisions_service
from app.services import spaces as spaces_service

router = APIRouter()
follows_router = APIRouter()
notifications_router = APIRouter()
stream_router = APIRouter()


def _comment_model(comment: Comment, replies: list[Comment]) -> CommentRead:
    return CommentRead(
        id=comment.id,
        author_id=comment.author_id,
        author_label=comment.author_label,
        body=comment.body,
        edited=comment.edited,
        created_at=comment.created_at,
        replies=[_comment_model(reply, []) for reply in replies],
    )


@router.get(
    "/{map_id}/comments/{target_kind}/{target_id}", response_model=CommentsPage
)
async def list_comments(
    target_kind: str,
    target_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> CommentsPage:
    threads = await collab.threads_for(db, target_kind, target_id)
    unread = (await collab.unread_by_target(db, user, process_map.id)).get(
        target_id, 0
    )
    return CommentsPage(
        threads=[_comment_model(root, replies) for root, replies in threads],
        unread=unread,
    )


@router.post(
    "/{map_id}/comments/{target_kind}/{target_id}",
    response_model=CommentRead,
    status_code=status.HTTP_201_CREATED,
)
async def add_comment(
    target_kind: str,
    target_id: uuid.UUID,
    payload: CommentCreate,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    _contributor: OrganizationMember = Depends(require_contributor),
) -> CommentRead:
    try:
        await details_service.resolve(db, process_map, target_kind, target_id)
    except details_service.UnknownTarget as unknown:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(unknown)) from unknown

    try:
        comment = await collab.add_comment(
            db,
            process_map,
            target_kind,
            target_id,
            author=user,
            body=payload.body,
            parent_comment_id=payload.parent_comment_id,
        )
    except collab.CommentRule as rule:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(rule)) from rule

    # In the stream, but not fanned out twice: the comment service already
    # told the thread and the followers, with better words.
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.COMMENT_ADDED,
        target_kind=target_kind, target_id=target_id,
        detail="Commented", notify_followers=False,
    )
    return _comment_model(comment, [])


async def _comment_on_map(
    db: AsyncSession, process_map: ProcessMap, comment_id: uuid.UUID
) -> Comment:
    comment = await db.get(Comment, comment_id)
    if comment is None or comment.map_id != process_map.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such comment.")
    return comment


@router.put("/{map_id}/comments/{comment_id}", response_model=CommentRead)
async def edit_comment(
    comment_id: uuid.UUID,
    payload: CommentEdit,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    _contributor: OrganizationMember = Depends(require_contributor),
) -> CommentRead:
    comment = await _comment_on_map(db, process_map, comment_id)
    try:
        edited = await collab.edit_comment(db, comment, user, payload.body)
    except collab.CommentRule as rule:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(rule)) from rule
    return _comment_model(edited, [])


@router.delete(
    "/{map_id}/comments/{comment_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_comment(
    comment_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    membership: OrganizationMember = Depends(get_membership),
) -> Response:
    comment = await _comment_on_map(db, process_map, comment_id)
    try:
        await collab.remove_comment(db, comment, user, membership.is_admin)
    except collab.CommentRule as rule:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(rule)) from rule
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{map_id}/comments/{target_kind}/{target_id}/read",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def mark_comments_read(
    target_kind: str,
    target_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    """Clear the balloon: the caller has looked at this conversation."""
    await collab.mark_read(db, user, target_kind, target_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{map_id}/comments/unread", response_model=dict[str, int])
async def unread_comment_balloons(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, int]:
    """Per-element unread counts, so the canvas can draw its balloons."""
    counts = await collab.unread_by_target(db, user, process_map.id)
    return {str(target_id): count for target_id, count in counts.items()}


# ------------------------------------------------------------------ follows


@follows_router.get("", response_model=list[FollowRead])
async def list_follows(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[FollowRead]:
    follows = await collab.follows_for(db, user)
    map_names = {}
    node_labels = {}
    map_ids = {follow.target_id for follow in follows if follow.target_kind == "map"}
    node_ids = {follow.target_id for follow in follows if follow.target_kind == "node"}
    if map_ids:
        map_names = {
            row.id: row.name
            for row in await db.scalars(
                select(ProcessMap).where(ProcessMap.id.in_(map_ids))
            )
        }
    if node_ids:
        node_labels = {
            row.id: row.label or "Untitled activity"
            for row in await db.scalars(select(Node).where(Node.id.in_(node_ids)))
        }
    return [
        FollowRead(
            target_kind=follow.target_kind,
            target_id=follow.target_id,
            map_id=follow.map_id,
            label=(
                map_names.get(follow.target_id)
                or node_labels.get(follow.target_id)
                or ""
            ),
        )
        for follow in follows
    ]


@follows_router.post("", status_code=status.HTTP_204_NO_CONTENT)
async def follow(
    payload: FollowWrite,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    membership: OrganizationMember = Depends(get_membership),
) -> Response:
    if payload.target_kind not in ("map", "node"):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Follow a map or a node."
        )
    process_map = await db.get(ProcessMap, payload.map_id)
    if (
        process_map is None
        or process_map.organization_id != membership.organization_id
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Process map not found")
    access = await spaces_service.access_for(db, membership)
    if not access.can_view(process_map.space_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Process map not found")

    await collab.set_follow(
        db, user, payload.target_kind, payload.target_id, payload.map_id, True
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@follows_router.delete(
    "/{target_kind}/{target_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def unfollow(
    target_kind: str,
    target_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    await collab.set_follow(db, user, target_kind, target_id, uuid.uuid4(), False)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------ notifications


@notifications_router.get("", response_model=NotificationsPage)
async def list_notifications(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> NotificationsPage:
    rows, unread = await collab.notifications_for(db, user, limit, offset)
    return NotificationsPage(
        notifications=[NotificationRead.model_validate(row, from_attributes=True) for row in rows],
        unread=unread,
    )


@notifications_router.post("/read", status_code=status.HTTP_204_NO_CONTENT)
async def mark_notifications_read(
    payload: NotificationsMarkRead,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    await collab.mark_notifications_read(db, user, payload.ids)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------------- stream


@stream_router.get("", response_model=StreamPage)
async def activity_stream(
    followed: bool = False,
    actor: str | None = Query(default=None, max_length=255),
    space_id: uuid.UUID | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    membership: OrganizationMember = Depends(get_membership),
) -> StreamPage:
    """Who did what, account-wide — narrowed to Followed Items on request."""
    access = await spaces_service.access_for(db, membership)
    entries = await collab.stream(
        db,
        access,
        followed_by=user if followed else None,
        actor=actor,
        space_id=space_id,
        limit=limit,
        offset=offset,
    )
    return StreamPage(entries=[StreamEntry(**entry) for entry in entries])
