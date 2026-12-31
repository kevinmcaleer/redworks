"""Everything an element says about itself, in one place.

The Details dialog asks four things — properties, problems, documentation,
attachments — of an activity, a milestone or a process, and gets the same shape
back for all three. That is the point of the polymorphic target: a milestone is
a documentation carrier in its own right, and "the Ordering stage takes three
days and everything stalls there" is a fact about the process that has nowhere
else to live.

This module is the one that knows how to turn ``(target_kind, target_id)`` into
a row, and refuses a target that does not belong to the map being edited —
without that check the target id alone would be enough to read another
organisation's documentation.
"""
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    ImprovementArea,
    Milestone,
    Node,
    ProcessMap,
    properties as vocabulary,
)
from app.services import attachments as attachments_service
from app.services import properties as properties_service


class UnknownTarget(Exception):
    """The target does not exist, or is not part of this map."""


async def resolve(
    db: AsyncSession, process_map: ProcessMap, target_kind: str, target_id: uuid.UUID
):
    """The row a target names, checked against the map it should belong to."""
    if target_kind == vocabulary.MAP:
        if target_id != process_map.id:
            raise UnknownTarget("That process is not this one.")
        return process_map

    if target_kind == vocabulary.NODE:
        node = await db.get(Node, target_id)
        if node is None or node.map_id != process_map.id:
            raise UnknownTarget("That element is not on this map.")
        return node

    if target_kind == vocabulary.MILESTONE:
        milestone = await db.get(Milestone, target_id)
        if milestone is None or milestone.map_id != process_map.id:
            raise UnknownTarget("That milestone is not on this map.")
        return milestone

    raise UnknownTarget(f"There is nothing of kind {target_kind!r} to document.")


def _name_of(target) -> str:
    if isinstance(target, Node):
        return target.label or "Untitled element"
    if isinstance(target, Milestone):
        return target.name
    return target.name


async def read(
    db: AsyncSession, process_map: ProcessMap, target_kind: str, target_id: uuid.UUID
) -> dict:
    """The whole dialog's worth of an element, in one round trip.

    One request rather than four because the dialog opens all at once, and four
    requests would mean four chances for one tab to be showing something the
    others contradict.
    """
    target = await resolve(db, process_map, target_kind, target_id)
    answers = await properties_service.read_all(
        db, target_kind, target_id, process_map.organization_id
    )

    return {
        "target_kind": target_kind,
        "target_id": target_id,
        "name": _name_of(target),
        "properties": answers,
        # Derived, never stored: work plus wait is a sum, and a stored total
        # would be a third number able to disagree with the two it came from.
        "cycle_time": properties_service.cycle_time(answers),
        "documentation": target.documentation,
        "problems": [
            problem_json(problem)
            for problem in await problems_for(db, target_kind, target_id)
        ],
        "attachments": [
            attachment_json(attachment)
            for attachment in await attachments_service.for_target(
                db, target_kind, target_id
            )
        ],
    }


async def write(
    db: AsyncSession,
    process_map: ProcessMap,
    target_kind: str,
    target_id: uuid.UUID,
    *,
    answers: dict | None = None,
    documentation: str | None = None,
    documentation_given: bool = False,
) -> None:
    """Record what the dialog changed.

    ``documentation_given`` rather than checking for ``None``: clearing the
    documentation and leaving it alone are different intentions, and a dialog
    that only showed the Details tab must not empty the Documentation one.
    """
    target = await resolve(db, process_map, target_kind, target_id)

    if answers:
        await properties_service.write(
            db, target_kind, target_id, answers, process_map.organization_id
        )

    if documentation_given:
        target.documentation = documentation or None

    await db.flush()


# ------------------------------------------------------------- problems


async def problems_for(
    db: AsyncSession, target_kind: str, target_id: uuid.UUID
) -> list[ImprovementArea]:
    """Problems recorded against one element.

    Nodes are matched on ``node_id`` as well as the polymorphic pair: problems
    existed against activities from Roadmap 01, and rows written then are still
    problems with that activity.
    """
    condition = (ImprovementArea.target_kind == target_kind) & (
        ImprovementArea.target_id == target_id
    )
    if target_kind == vocabulary.NODE:
        condition = condition | (ImprovementArea.node_id == target_id)

    rows = await db.scalars(
        select(ImprovementArea)
        .where(condition)
        .order_by(ImprovementArea.created_at, ImprovementArea.id)
    )
    return list(rows)


async def problem_counts(db: AsyncSession, map_id: uuid.UUID) -> dict[uuid.UUID, int]:
    """How many problems each element on a map carries.

    Loaded in one query alongside the canvas so the diagram can mark the
    elements that have them. A marker that needed a request per node would be a
    marker nobody switched on.
    """
    rows = await db.scalars(
        select(ImprovementArea).where(ImprovementArea.map_id == map_id)
    )

    counts: dict[uuid.UUID, int] = {}
    for problem in rows:
        for key in (problem.node_id, problem.target_id):
            if key is not None:
                counts[key] = counts.get(key, 0) + 1
                break
    return counts


async def problems_by_step(
    db: AsyncSession, map_id: uuid.UUID
) -> dict[uuid.UUID, list[dict]]:
    """Every problem recorded against a step of this map."""
    rows = await db.scalars(
        select(ImprovementArea)
        .where(ImprovementArea.map_id == map_id)
        .order_by(ImprovementArea.created_at, ImprovementArea.id)
    )
    found: dict[uuid.UUID, list[dict]] = {}
    for problem in rows:
        step_id = problem.node_id
        if step_id is None and problem.target_kind == vocabulary.NODE:
            step_id = problem.target_id
        if step_id is not None:
            found.setdefault(step_id, []).append(problem_json(problem))
    return found


def problem_json(problem: ImprovementArea) -> dict:
    return {
        "id": problem.id,
        "title": problem.title,
        "description": problem.description,
        "severity": problem.severity,
        "frequency": problem.frequency,
        "priority": problem.priority,
        "status": problem.status,
        "copied_from_id": problem.copied_from_id,
    }


def attachment_json(attachment) -> dict:
    return {
        "id": attachment.id,
        "kind": attachment.kind,
        "name": attachment.name,
        "url": attachment.url,
        "content_type": attachment.content_type,
        "size_bytes": attachment.size_bytes,
        "embedded": attachment.embedded,
    }


async def add_problem(
    db: AsyncSession,
    process_map: ProcessMap,
    target_kind: str,
    target_id: uuid.UUID,
    *,
    title: str,
    description: str | None,
    severity: str | None,
    frequency: str | None,
    created_by: uuid.UUID,
) -> ImprovementArea:
    await resolve(db, process_map, target_kind, target_id)

    problem = ImprovementArea(
        map_id=process_map.id,
        # Kept as well as the polymorphic pair, so everything written against
        # activities before Roadmap 10 and everything written after it are the
        # same rows to anything that reads them.
        node_id=target_id if target_kind == vocabulary.NODE else None,
        target_kind=target_kind,
        target_id=target_id,
        title=title,
        description=description,
        severity=_one_of(severity, vocabulary.SEVERITIES),
        frequency=_one_of(frequency, vocabulary.FREQUENCIES),
        created_by=created_by,
    )
    db.add(problem)
    await db.flush()
    return problem


def _one_of(value: str | None, allowed: tuple[str, ...]) -> str | None:
    """Keep a value only if it is one of the ones that mean something.

    A severity of "quite bad" would sort and group as its own category forever,
    so it is dropped rather than stored — the problem is still recorded, which
    is the part that matters.
    """
    return value if value in allowed else None


async def update_problem(
    db: AsyncSession, problem: ImprovementArea, changes: dict
) -> ImprovementArea:
    for field in ("title", "description", "status", "priority"):
        if field in changes and changes[field] is not None:
            setattr(problem, field, changes[field])

    if "severity" in changes:
        problem.severity = _one_of(changes["severity"], vocabulary.SEVERITIES)
    if "frequency" in changes:
        problem.frequency = _one_of(changes["frequency"], vocabulary.FREQUENCIES)

    await db.flush()
    return problem
