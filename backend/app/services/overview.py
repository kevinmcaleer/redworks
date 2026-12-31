"""What the Processes page says about each process: one line, no opening it."""
import uuid
from dataclasses import dataclass, field

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    ElementPropertyValue,
    GlossaryValue,
    ImprovementArea,
    Node,
    node_kinds,
    properties,
)

#: Problems this bad are counted on their own.
SEVERE = ("high", "critical")
RESOLVED = "resolved"


@dataclass
class Overview:
    steps: int = 0
    pain_points: int = 0
    severe: int = 0
    systems: list[str] = field(default_factory=list)


async def read(
    db: AsyncSession, map_ids: list[uuid.UUID]
) -> dict[uuid.UUID, Overview]:
    """Steps, systems and open pain points of each map, three queries for all."""
    found = {map_id: Overview() for map_id in map_ids}

    steps = await db.execute(
        select(Node.map_id, func.count())
        .where(
            Node.map_id.in_(map_ids),
            Node.kind == node_kinds.ACTIVITY,
            func.trim(func.coalesce(Node.label, "")) != "",
        )
        .group_by(Node.map_id)
    )
    for map_id, count in steps:
        found[map_id].steps = count

    problems = await db.execute(
        select(
            ImprovementArea.map_id,
            func.count(),
            func.count().filter(ImprovementArea.severity.in_(SEVERE)),
        )
        .where(
            ImprovementArea.map_id.in_(map_ids), ImprovementArea.status != RESOLVED
        )
        .group_by(ImprovementArea.map_id)
    )
    for map_id, count, severe in problems:
        found[map_id].pain_points = count
        found[map_id].severe = severe

    systems = await db.execute(
        select(Node.map_id, GlossaryValue.value)
        .join(ElementPropertyValue, ElementPropertyValue.target_id == Node.id)
        .join(GlossaryValue, GlossaryValue.id == ElementPropertyValue.glossary_value_id)
        .where(
            Node.map_id.in_(map_ids),
            ElementPropertyValue.target_kind == properties.NODE,
            GlossaryValue.category == properties.SYSTEMS,
        )
        .distinct()
        .order_by(GlossaryValue.value)
    )
    for map_id, name in systems:
        found[map_id].systems.append(name)
    return found
