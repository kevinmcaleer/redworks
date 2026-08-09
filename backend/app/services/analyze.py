"""Analyze mode: the documented properties, read as overlays.

One shape answers both views: every attribute the organisation asks about,
with a per-map total where totalling means something and the per-element
values that let the client draw bars on exactly the elements holding them.
Numbers and durations total; choices and text count occurrences instead — a
sum of "high" would be nonsense, but "high appears four times" is a finding.

Cycle Time appears as an attribute of its own even though it is never stored:
work plus wait per element, derived exactly as the Details dialog derives it.
"""
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Node, ProcessMap, node_kinds, properties as vocabulary
from app.services import properties as properties_service

#: The derived attribute's key — distinct from any stored definition.
CYCLE_TIME_KEY = "cycle_time"

NUMERIC_TYPES = (vocabulary.NUMBER, vocabulary.DURATION)


def _attribute(definition_key, label, value_type, values: dict) -> dict:
    """One attribute's overlay: totals for numbers, counts for the rest."""
    if value_type in NUMERIC_TYPES or definition_key == CYCLE_TIME_KEY:
        numeric = {
            node_id: float(value)
            for node_id, value in values.items()
            if isinstance(value, (int, float))
        }
        return {
            "key": definition_key,
            "label": label,
            "value_type": value_type,
            "total": sum(numeric.values()) if numeric else None,
            "max": max(numeric.values()) if numeric else None,
            "values": [
                {"node_id": node_id, "value": value, "display": None}
                for node_id, value in numeric.items()
            ],
        }

    counts: dict[str, int] = {}
    spoken: list[dict] = []
    for node_id, value in values.items():
        entries = value if isinstance(value, list) else [value]
        for entry in entries:
            text = str(entry)
            counts[text] = counts.get(text, 0) + 1
        spoken.append(
            {
                "node_id": node_id,
                "value": None,
                "display": ", ".join(str(entry) for entry in entries),
            }
        )
    return {
        "key": definition_key,
        "label": label,
        "value_type": value_type,
        "total": None,
        "max": None,
        "values": spoken,
        "counts": [
            {"value": value, "count": count}
            for value, count in sorted(counts.items(), key=lambda item: -item[1])
        ],
    }


def build(
    definitions: list,
    answers: dict[tuple[str, uuid.UUID], dict],
    activities: list[Node],
) -> dict:
    """The Analyze payload from definitions, answers and the activities."""
    attributes = []

    for definition in definitions:
        values = {}
        for activity in activities:
            value = answers.get((vocabulary.NODE, activity.id), {}).get(definition.key)
            if value is not None and value != []:
                values[str(activity.id)] = value
        if values:
            attributes.append(
                _attribute(definition.key, definition.label, definition.value_type, values)
            )

    cycle_values = {}
    for activity in activities:
        cycle = properties_service.cycle_time(
            answers.get((vocabulary.NODE, activity.id), {})
        )
        if cycle is not None:
            cycle_values[str(activity.id)] = cycle
    if cycle_values:
        attributes.append(
            _attribute(CYCLE_TIME_KEY, "Cycle Time", vocabulary.DURATION, cycle_values)
        )

    return {"attributes": attributes}


async def read(db: AsyncSession, process_map: ProcessMap) -> dict:
    """Analyze the working version."""
    activities = list(
        await db.scalars(
            select(Node).where(
                Node.map_id == process_map.id, Node.kind == node_kinds.ACTIVITY
            )
        )
    )
    definitions = await properties_service.definitions(
        db, process_map.organization_id
    )
    answers = await properties_service.read_many(
        db,
        [(vocabulary.NODE, activity.id) for activity in activities],
        process_map.organization_id,
    )
    return build(definitions, answers, activities)
