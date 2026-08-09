"""Comments, follows, notifications and the activity stream.

One module because they are one loop: a comment lands, the thread's people
are told, the element's followers are told, and the stream shows it — the
same event seen at three distances.
"""
import uuid

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Comment,
    CommentRead,
    Follow,
    Notification,
    ProcessMap,
    RevisionEvent,
    User,
    collaboration as kinds,
)
from app.services.security import now
from app.services.spaces import SpaceAccess


class CommentRule(Exception):
    """The comment rules said no, and this is why."""


def _label(user: User) -> str:
    return user.display_name or user.email


# ---------------------------------------------------------------- comments


async def add_comment(
    db: AsyncSession,
    process_map: ProcessMap,
    target_kind: str,
    target_id: uuid.UUID,
    *,
    author: User,
    body: str,
    parent_comment_id: uuid.UUID | None = None,
) -> Comment:
    parent: Comment | None = None
    if parent_comment_id is not None:
        parent = await db.get(Comment, parent_comment_id)
        if parent is None or parent.map_id != process_map.id:
            raise CommentRule("That thread is not on this blueprint.")
        # Threads stay one level deep: replying to a reply joins its thread.
        if parent.parent_comment_id is not None:
            parent = await db.get(Comment, parent.parent_comment_id)

    comment = Comment(
        map_id=process_map.id,
        target_kind=target_kind,
        target_id=target_id,
        parent_comment_id=parent.id if parent else None,
        author_id=author.id,
        author_label=_label(author),
        body=body.strip(),
    )
    db.add(comment)
    await db.flush()

    await _notify_about_comment(db, process_map, comment, parent, author)
    return comment


async def _notify_about_comment(
    db: AsyncSession,
    process_map: ProcessMap,
    comment: Comment,
    parent: Comment | None,
    author: User,
) -> None:
    """Thread people hear "reply"; followers hear "comment"; nobody twice."""
    told: set[uuid.UUID] = {author.id}

    if parent is not None:
        thread_people = {
            person
            for person in [parent.author_id]
            + list(
                await db.scalars(
                    select(Comment.author_id).where(
                        Comment.parent_comment_id == parent.id
                    )
                )
            )
            if person is not None and person not in told
        }
        for person in thread_people:
            await notify(
                db,
                person,
                kind=kinds.REPLY,
                actor_label=comment.author_label,
                detail=f"replied in a thread on '{process_map.name}'",
                map_id=process_map.id,
                target_kind=comment.target_kind,
                target_id=comment.target_id,
            )
        told |= thread_people

    for person in await followers_of(
        db, process_map.id, comment.target_id
    ):
        if person in told:
            continue
        await notify(
            db,
            person,
            kind=kinds.COMMENT,
            actor_label=comment.author_label,
            detail=f"commented on '{process_map.name}'",
            map_id=process_map.id,
            target_kind=comment.target_kind,
            target_id=comment.target_id,
        )
        told.add(person)


async def threads_for(
    db: AsyncSession, target_kind: str, target_id: uuid.UUID
) -> list[tuple[Comment, list[Comment]]]:
    """Roots oldest-first, each with its replies oldest-first."""
    rows = list(
        await db.scalars(
            select(Comment)
            .where(
                Comment.target_kind == target_kind, Comment.target_id == target_id
            )
            .order_by(Comment.created_at, Comment.id)
        )
    )
    replies: dict[uuid.UUID, list[Comment]] = {}
    roots: list[Comment] = []
    for comment in rows:
        if comment.parent_comment_id is None:
            roots.append(comment)
        else:
            replies.setdefault(comment.parent_comment_id, []).append(comment)
    return [(root, replies.get(root.id, [])) for root in roots]


async def edit_comment(
    db: AsyncSession, comment: Comment, requester: User, body: str
) -> Comment:
    if comment.author_id != requester.id:
        raise CommentRule("Only the author can edit a comment.")
    comment.body = body.strip()
    comment.edited = True
    await db.flush()
    return comment


async def remove_comment(
    db: AsyncSession, comment: Comment, requester: User, is_admin: bool
) -> None:
    """The no-delete-once-replied rule, with the admin override.

    A reply is a claim about what it answered; deleting the question from
    under it would falsify the record. An admin removing a whole thread is a
    moderation decision, which is different — and takes the replies too.
    """
    replied = await db.scalar(
        select(func.count()).select_from(Comment).where(
            Comment.parent_comment_id == comment.id
        )
    )
    if not is_admin:
        if comment.author_id != requester.id:
            raise CommentRule("Only the author can delete a comment.")
        if (replied or 0) > 0:
            raise CommentRule(
                "This comment has replies, so it stays. An administrator can "
                "remove the whole thread."
            )
    await db.delete(comment)
    await db.flush()


async def mark_read(
    db: AsyncSession, user: User, target_kind: str, target_id: uuid.UUID
) -> None:
    watermark = await db.scalar(
        select(CommentRead).where(
            CommentRead.user_id == user.id,
            CommentRead.target_kind == target_kind,
            CommentRead.target_id == target_id,
        )
    )
    if watermark is None:
        watermark = CommentRead(
            user_id=user.id,
            target_kind=target_kind,
            target_id=target_id,
            last_read_at=now(),
        )
        db.add(watermark)
    else:
        watermark.last_read_at = now()
    await db.flush()


async def unread_by_target(
    db: AsyncSession, user: User, map_id: uuid.UUID
) -> dict[uuid.UUID, int]:
    """Per-element unread balloons for a whole blueprint, in two queries.

    A comment is unread when it is newer than the caller's watermark for its
    element (or there is no watermark) and someone else wrote it.
    """
    watermarks = {
        (row.target_kind, row.target_id): row.last_read_at
        for row in await db.scalars(
            select(CommentRead).where(CommentRead.user_id == user.id)
        )
    }

    counts: dict[uuid.UUID, int] = {}
    for comment in await db.scalars(
        select(Comment).where(Comment.map_id == map_id)
    ):
        if comment.author_id == user.id:
            continue
        seen_at = watermarks.get((comment.target_kind, comment.target_id))
        if seen_at is None or comment.created_at > seen_at:
            counts[comment.target_id] = counts.get(comment.target_id, 0) + 1
    return counts


# ------------------------------------------------------------------ follows


async def set_follow(
    db: AsyncSession,
    user: User,
    target_kind: str,
    target_id: uuid.UUID,
    map_id: uuid.UUID,
    following: bool,
) -> None:
    existing = await db.scalar(
        select(Follow).where(
            Follow.user_id == user.id,
            Follow.target_kind == target_kind,
            Follow.target_id == target_id,
        )
    )
    if following and existing is None:
        db.add(
            Follow(
                user_id=user.id,
                target_kind=target_kind,
                target_id=target_id,
                map_id=map_id,
            )
        )
        await db.flush()
    if not following and existing is not None:
        await db.delete(existing)
        await db.flush()


async def follows_for(db: AsyncSession, user: User) -> list[Follow]:
    rows = await db.scalars(
        select(Follow).where(Follow.user_id == user.id).order_by(Follow.created_at)
    )
    return list(rows)


async def followers_of(
    db: AsyncSession, map_id: uuid.UUID, target_id: uuid.UUID | None = None
) -> set[uuid.UUID]:
    """Who follows this blueprint — or this specific element within it."""
    condition = (Follow.target_kind == "map") & (Follow.target_id == map_id)
    if target_id is not None:
        condition = condition | (
            (Follow.target_kind == "node") & (Follow.target_id == target_id)
        )
    rows = await db.scalars(select(Follow.user_id).where(condition))
    return set(rows)


async def followed_map_ids(db: AsyncSession, user: User) -> set[uuid.UUID]:
    """Every blueprint a follow touches — directly, or via one of its elements."""
    rows = await db.scalars(select(Follow.map_id).where(Follow.user_id == user.id))
    return set(rows)


# ------------------------------------------------------------ notifications


async def notify(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    kind: str,
    actor_label: str,
    detail: str,
    map_id: uuid.UUID | None = None,
    target_kind: str | None = None,
    target_id: uuid.UUID | None = None,
) -> None:
    db.add(
        Notification(
            user_id=user_id,
            kind=kind,
            map_id=map_id,
            target_kind=target_kind,
            target_id=target_id,
            actor_label=actor_label,
            detail=detail,
        )
    )
    await db.flush()

    # The bell hears about it without polling; a missed ping only means the
    # count catches up on the next page load.
    from app.services import realtime

    await realtime.publish_notification(user_id)


async def fan_out_change(
    db: AsyncSession, event: RevisionEvent, actor: User
) -> None:
    """Tell everyone following what a revision event touched.

    Called from ``revisions.record`` — the one chokepoint every mutation
    already passes through, which is what makes "changes to followed items"
    a property of the system rather than a per-endpoint chore. Following an
    individual activity notifies on that activity's events; following the
    blueprint notifies on all of them.
    """
    followers = await followers_of(db, event.map_id, event.target_id)
    followers.discard(actor.id)
    if not followers:
        return

    map_name = await db.scalar(
        select(ProcessMap.name).where(ProcessMap.id == event.map_id)
    )
    for person in followers:
        await notify(
            db,
            person,
            kind=kinds.FOLLOWED_CHANGE,
            actor_label=event.actor_label,
            detail=event.detail or f"changed '{map_name}'",
            map_id=event.map_id,
            target_kind=event.target_kind,
            target_id=event.target_id,
        )


async def notifications_for(
    db: AsyncSession, user: User, limit: int = 50, offset: int = 0
) -> tuple[list[Notification], int]:
    unread = await db.scalar(
        select(func.count()).select_from(Notification).where(
            Notification.user_id == user.id, Notification.read.is_(False)
        )
    )
    rows = await db.scalars(
        select(Notification)
        .where(Notification.user_id == user.id)
        .order_by(Notification.created_at.desc(), Notification.id.desc())
        .limit(limit)
        .offset(offset)
    )
    return list(rows), int(unread or 0)


async def mark_notifications_read(
    db: AsyncSession, user: User, ids: list[uuid.UUID] | None = None
) -> None:
    query = update(Notification).where(
        Notification.user_id == user.id, Notification.read.is_(False)
    )
    if ids is not None:
        query = query.where(Notification.id.in_(ids))
    await db.execute(query.values(read=True))
    await db.flush()


async def clear_notifications(db: AsyncSession, user: User) -> None:
    await db.execute(delete(Notification).where(Notification.user_id == user.id))
    await db.flush()


# ------------------------------------------------------------------- stream


async def stream(
    db: AsyncSession,
    access: SpaceAccess,
    *,
    followed_by: User | None = None,
    actor: str | None = None,
    space_id: uuid.UUID | None = None,
    limit: int = 50,
    offset: int = 0,
) -> list[dict]:
    """The account's activity, newest first, filtered to what the caller sees.

    Built on the revision trail: every mutation already lands there
    attributed, so the stream is a read, not a second bookkeeping system.
    """
    maps = {
        process_map.id: process_map
        for process_map in await db.scalars(
            select(ProcessMap).where(
                ProcessMap.organization_id == access.membership.organization_id
            )
        )
        if access.can_view(process_map.space_id)
    }

    wanted = set(maps)
    if followed_by is not None:
        wanted &= await followed_map_ids(db, followed_by)
    if space_id is not None:
        from app.services.spaces import subtree_ids

        scope = subtree_ids(access, space_id)
        wanted = {
            map_id for map_id in wanted if maps[map_id].space_id in scope
        }
    if not wanted:
        return []

    query = (
        select(RevisionEvent)
        .where(RevisionEvent.map_id.in_(wanted))
        .order_by(RevisionEvent.created_at.desc(), RevisionEvent.id.desc())
        .limit(limit)
        .offset(offset)
    )
    if actor:
        query = query.where(RevisionEvent.actor_label.ilike(f"%{actor}%"))

    return [
        {
            "id": str(event.id),
            "map_id": str(event.map_id),
            "map_name": maps[event.map_id].name,
            "actor_label": event.actor_label,
            "change_type": event.change_type,
            "target_kind": event.target_kind,
            "target_id": str(event.target_id) if event.target_id else None,
            "target_label": event.target_label,
            "detail": event.detail,
            "created_at": event.created_at.isoformat(),
        }
        for event in await db.scalars(query)
    ]
