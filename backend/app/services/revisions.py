"""The revision trail: who changed what, when.

One event per mutating API call, recorded where the call already knows its
actor and its target. Element-scoped calls attribute the element; bulk saves
are honest about their grain and say what kind of save they were. An audit
trail that invented per-element detail it could not attribute would be worse
than one that states its resolution.
"""
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import RevisionEvent, User


def _label(user: User) -> str:
    return user.display_name or user.email


async def record(
    db: AsyncSession,
    map_id: uuid.UUID,
    user: User,
    change_type: str,
    *,
    target_kind: str | None = None,
    target_id: uuid.UUID | None = None,
    target_label: str | None = None,
    detail: str | None = None,
    notify_followers: bool = True,
) -> RevisionEvent:
    event = RevisionEvent(
        map_id=map_id,
        actor_id=user.id,
        actor_label=_label(user),
        change_type=change_type,
        target_kind=target_kind,
        target_id=target_id,
        target_label=target_label,
        detail=detail,
    )
    db.add(event)
    await db.flush()

    if notify_followers:
        # Here rather than per endpoint: every mutation passes through this
        # function, so "changes to followed items notify" is a property of
        # the system, not a chore each new route can forget. Imported lazily
        # because collaboration reads the trail this module writes.
        from app.services import collaboration

        await collaboration.fan_out_change(db, event, user)

    # The same chokepoint carries the live signal: watchers of the map hear
    # what changed; the organisation's stream pages hear that something did.
    from app.models import ProcessMap
    from app.services import realtime

    process_map = await db.get(ProcessMap, map_id)
    if process_map is not None:
        await realtime.publish_change(
            process_map.organization_id,
            map_id,
            change_type,
            actor_id=user.id,
            target_kind=target_kind,
            target_id=target_id,
        )

    return event


async def for_map(
    db: AsyncSession, map_id: uuid.UUID, limit: int = 100, offset: int = 0
) -> tuple[list[RevisionEvent], int]:
    """Newest first, with the total so the panel can say how much history exists."""
    total = await db.scalar(
        select(func.count()).select_from(RevisionEvent).where(
            RevisionEvent.map_id == map_id
        )
    )
    rows = await db.scalars(
        select(RevisionEvent)
        .where(RevisionEvent.map_id == map_id)
        .order_by(RevisionEvent.created_at.desc(), RevisionEvent.id.desc())
        .limit(limit)
        .offset(offset)
    )
    return list(rows), int(total or 0)
