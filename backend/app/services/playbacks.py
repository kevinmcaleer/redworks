"""Playbacks: authored walks through a blueprint.

The service stores and bounds them; the walking itself — inference, branch
switching, accumulation — lives client-side against the canvas, because a
path is authored by clicking the diagram and must respond at click speed.
What is enforced here is what must hold however the client behaves: the
ceiling of ten, and that every step names an element of this map.
"""
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Node, Playback, ProcessMap
from app.models.analysis import MAX_PLAYBACKS


class PlaybackLimit(Exception):
    def __init__(self) -> None:
        super().__init__(
            f"A blueprint carries at most {MAX_PLAYBACKS} playbacks. "
            "Delete one to make room."
        )


class UnknownStep(Exception):
    """A step names an element that is not on this map."""


async def for_map(db: AsyncSession, map_id: uuid.UUID) -> list[Playback]:
    rows = await db.scalars(
        select(Playback)
        .where(Playback.map_id == map_id)
        .order_by(Playback.order_index, Playback.created_at, Playback.id)
    )
    return list(rows)


async def _checked_steps(
    db: AsyncSession, process_map: ProcessMap, steps: list
) -> list[str]:
    wanted = []
    for step in steps or []:
        try:
            wanted.append(uuid.UUID(str(step)))
        except ValueError as bad:
            raise UnknownStep(f"{step!r} is not an element id.") from bad

    if not wanted:
        return []

    known = set(
        await db.scalars(
            select(Node.id).where(Node.map_id == process_map.id, Node.id.in_(wanted))
        )
    )
    for step in wanted:
        if step not in known:
            raise UnknownStep("A step names an element that is not on this map.")
    return [str(step) for step in wanted]


async def create(
    db: AsyncSession,
    process_map: ProcessMap,
    *,
    name: str,
    description: str | None,
    steps: list,
    created_by: uuid.UUID,
) -> Playback:
    count = await db.scalar(
        select(func.count()).select_from(Playback).where(
            Playback.map_id == process_map.id
        )
    )
    if (count or 0) >= MAX_PLAYBACKS:
        raise PlaybackLimit()

    playback = Playback(
        map_id=process_map.id,
        name=name.strip() or "Untitled playback",
        description=(description or "").strip() or None,
        path={"steps": await _checked_steps(db, process_map, steps)},
        created_by=created_by,
        order_index=count or 0,
    )
    db.add(playback)
    await db.flush()
    return playback


async def update(
    db: AsyncSession,
    process_map: ProcessMap,
    playback: Playback,
    *,
    name: str | None = None,
    description: str | None = None,
    description_given: bool = False,
    steps: list | None = None,
) -> Playback:
    if name is not None and name.strip():
        playback.name = name.strip()
    if description_given:
        playback.description = (description or "").strip() or None
    if steps is not None:
        playback.path = {"steps": await _checked_steps(db, process_map, steps)}
    await db.flush()
    return playback


async def remove(db: AsyncSession, playback: Playback) -> None:
    await db.delete(playback)
    await db.flush()
