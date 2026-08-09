"""Colour legends: what the colours mean.

Two scopes, one table. Organisation templates (``map_id`` null) are the house
vocabulary of colour, administered centrally; a blueprint's own legend
(``map_id`` set) is what its diagram actually claims. Adopting a template is a
copy, not a reference — a blueprint's published claim must not change because
an admin re-edited the template afterwards.
"""
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ColorLegend


def _clean_entries(entries: list) -> list:
    cleaned = []
    for entry in entries or []:
        color = str(entry.get("color", "")).strip()
        label = str(entry.get("label", "")).strip()
        if color and label:
            cleaned.append({"color": color, "label": label})
    return cleaned


async def templates(db: AsyncSession, organization_id: uuid.UUID) -> list[ColorLegend]:
    """The organisation's predefined legends, for the adopt menu."""
    rows = await db.scalars(
        select(ColorLegend)
        .where(
            ColorLegend.organization_id == organization_id,
            ColorLegend.map_id.is_(None),
        )
        .order_by(ColorLegend.name, ColorLegend.id)
    )
    return list(rows)


async def create_template(
    db: AsyncSession, organization_id: uuid.UUID, name: str, entries: list
) -> ColorLegend:
    legend = ColorLegend(
        organization_id=organization_id,
        map_id=None,
        name=name.strip(),
        entries=_clean_entries(entries),
    )
    db.add(legend)
    await db.flush()
    return legend


async def update_template(
    db: AsyncSession, legend: ColorLegend, name: str | None, entries: list | None
) -> ColorLegend:
    if name is not None and name.strip():
        legend.name = name.strip()
    if entries is not None:
        legend.entries = _clean_entries(entries)
    await db.flush()
    return legend


async def remove(db: AsyncSession, legend: ColorLegend) -> None:
    await db.delete(legend)
    await db.flush()


async def for_map(db: AsyncSession, map_id: uuid.UUID) -> ColorLegend | None:
    return await db.scalar(select(ColorLegend).where(ColorLegend.map_id == map_id))


async def set_for_map(
    db: AsyncSession,
    organization_id: uuid.UUID,
    map_id: uuid.UUID,
    name: str,
    entries: list,
) -> ColorLegend:
    """Give the blueprint its legend, replacing whatever it said before."""
    legend = await for_map(db, map_id)
    if legend is None:
        legend = ColorLegend(
            organization_id=organization_id, map_id=map_id, name="", entries=[]
        )
        db.add(legend)
    legend.name = name.strip() or "Legend"
    legend.entries = _clean_entries(entries)
    await db.flush()
    return legend


async def clear_for_map(db: AsyncSession, map_id: uuid.UUID) -> None:
    legend = await for_map(db, map_id)
    if legend is not None:
        await db.delete(legend)
        await db.flush()
