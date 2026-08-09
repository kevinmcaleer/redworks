"""Reading and writing an element's documented properties.

One target kind is not special: an activity, a milestone and a process are all
asked the same questions, and this service is written against
``(target_kind, target_id)`` throughout so that stays true.

Values arrive from the API as JSON — a string, a number, a date string, or a
list of strings for a list property — and are stored in the typed column the
definition calls for. Coercion happens here rather than at the edge because the
definition is what decides the type, and only this module reads definitions.

**Participant is the exception, and deliberately so.** It is a documented
property like the rest, but its store is ``nodes.participant``: the lane
coupling reads it for every node on every render, and putting a join and a
type-dispatch in front of that would buy nothing. So this module reads and
writes the column when asked about Participants on a node, which keeps one
source of truth while the Details tab still lists it with everything else.
See migration 010 for the full reasoning.
"""
import uuid
from datetime import date, datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ElementPropertyValue, Node, PropertyDefinition, properties


async def ensure_definitions(db: AsyncSession) -> int:
    """Make sure the predefined set exists, adding any that do not.

    Migration 010 seeds these into a database that is being upgraded. This
    covers the other way in — a database created from the models, which is what
    the test suite does — and makes the seed idempotent either way, so the
    definitions are a fact about the code rather than about how a particular
    database happened to be built.

    Returns how many were added, which is zero on every run but the first.
    """
    existing = set(
        await db.scalars(
            select(PropertyDefinition.key).where(
                PropertyDefinition.organization_id.is_(None)
            )
        )
    )

    added = 0
    for index, definition in enumerate(properties.DEFINITIONS):
        if definition.key in existing:
            continue
        db.add(
            PropertyDefinition(
                key=definition.key,
                label=definition.label,
                value_type=definition.value_type,
                group_name=definition.group,
                help_text=definition.help_text or None,
                order_index=index,
            )
        )
        added += 1

    if added:
        await db.flush()
    return added


async def definitions(db: AsyncSession) -> list[PropertyDefinition]:
    """Every question the Details tab asks, in the order it asks them."""
    rows = await db.scalars(
        select(PropertyDefinition).order_by(
            PropertyDefinition.order_index, PropertyDefinition.key
        )
    )
    return list(rows)


async def _definitions_by_key(db: AsyncSession) -> dict[str, PropertyDefinition]:
    return {definition.key: definition for definition in await definitions(db)}


def _coerce(definition: PropertyDefinition, value) -> dict:
    """Put one value in the column its type calls for.

    An unparseable date or number is kept as text rather than dropped: what
    someone typed is evidence, and silently discarding it would lose the only
    record that they answered at all.
    """
    if definition.value_type == properties.NUMBER or definition.value_type == properties.DURATION:
        try:
            return {"value_number": float(value)}
        except (TypeError, ValueError):
            return {"value_text": str(value)}

    if definition.value_type == properties.DATE:
        if isinstance(value, date):
            return {"value_date": value}
        try:
            return {"value_date": datetime.fromisoformat(str(value)[:10]).date()}
        except (TypeError, ValueError):
            return {"value_text": str(value)}

    return {"value_text": str(value)}


def _read(definition: PropertyDefinition, row: ElementPropertyValue):
    if row.value_number is not None and definition.value_type in (
        properties.NUMBER,
        properties.DURATION,
    ):
        return row.value_number
    if row.value_date is not None:
        return row.value_date.isoformat()
    return row.value_text


async def read_all(db: AsyncSession, target_kind: str, target_id: uuid.UUID) -> dict:
    """Every answer this element has given, keyed by property.

    List properties come back as lists even when they hold one entry, and
    missing properties are simply absent — an unanswered question and an answer
    of "nothing" are different, and a blank string would claim the second.
    """
    by_key = await _definitions_by_key(db)
    by_id = {definition.id: definition for definition in by_key.values()}

    rows = await db.scalars(
        select(ElementPropertyValue)
        .where(
            ElementPropertyValue.target_kind == target_kind,
            ElementPropertyValue.target_id == target_id,
        )
        .order_by(ElementPropertyValue.position, ElementPropertyValue.id)
    )

    answers: dict = {}
    for row in rows:
        definition = by_id.get(row.definition_id)
        if definition is None:
            continue
        value = _read(definition, row)
        if definition.value_type == properties.TEXT_LIST:
            answers.setdefault(definition.key, []).append(value)
        else:
            answers[definition.key] = value

    if target_kind == properties.NODE:
        await _overlay_participant(db, target_id, answers)

    return answers


async def _overlay_participant(db: AsyncSession, node_id: uuid.UUID, answers: dict) -> None:
    """Participants comes from the column, which is where the lanes read it."""
    participant = await db.scalar(select(Node.participant).where(Node.id == node_id))
    cleaned = (participant or "").strip()
    if cleaned:
        answers[properties.PARTICIPANTS] = [cleaned]
    else:
        answers.pop(properties.PARTICIPANTS, None)


async def write(
    db: AsyncSession, target_kind: str, target_id: uuid.UUID, answers: dict
) -> None:
    """Record the answers given, replacing what this element said before.

    Only the properties present in ``answers`` are touched. A property whose
    value is ``None`` or an empty list is cleared, which is how an answer is
    withdrawn; one that is simply absent is left alone, so a dialog that shows
    one tab cannot wipe the others.
    """
    by_key = await _definitions_by_key(db)

    for key, value in answers.items():
        definition = by_key.get(key)
        if definition is None:
            continue

        if target_kind == properties.NODE and key == properties.PARTICIPANTS:
            await _write_participant(db, target_id, value)
            continue

        await db.execute(
            delete(ElementPropertyValue).where(
                ElementPropertyValue.target_kind == target_kind,
                ElementPropertyValue.target_id == target_id,
                ElementPropertyValue.definition_id == definition.id,
            )
        )

        for position, entry in enumerate(_as_entries(definition, value)):
            db.add(
                ElementPropertyValue(
                    target_kind=target_kind,
                    target_id=target_id,
                    definition_id=definition.id,
                    position=position,
                    **_coerce(definition, entry),
                )
            )

    await db.flush()


def _as_entries(definition: PropertyDefinition, value) -> list:
    """The values to store for one property: a list property may hold several."""
    if value is None:
        return []
    if definition.value_type == properties.TEXT_LIST:
        entries = value if isinstance(value, list) else [value]
        return [entry for entry in entries if str(entry).strip()]
    if isinstance(value, str) and not value.strip():
        return []
    return [value]


async def _write_participant(db: AsyncSession, node_id: uuid.UUID, value) -> None:
    """Write Participants where the lanes read it.

    A node has one lane, so the first entry wins if several are given. The
    others are not lost — Roadmap 06's coupling is one participant per
    activity, and a step genuinely done by two people is a modelling question
    (two activities, or a lane for the pair) rather than something to resolve
    silently here.
    """
    entries = value if isinstance(value, list) else [value]
    first = next((str(v).strip() for v in entries if v and str(v).strip()), None)

    node = await db.get(Node, node_id)
    if node is not None:
        node.participant = first


def cycle_time(answers: dict) -> float | None:
    """Work plus wait, in minutes, from a set of answers."""
    return properties.cycle_time(
        answers.get(properties.WORK_TIME), answers.get(properties.WAIT_TIME)
    )


async def clear(db: AsyncSession, target_kind: str, target_id: uuid.UUID) -> None:
    """Forget everything this element answered. Used when it is deleted."""
    await db.execute(
        delete(ElementPropertyValue).where(
            ElementPropertyValue.target_kind == target_kind,
            ElementPropertyValue.target_id == target_id,
        )
    )
