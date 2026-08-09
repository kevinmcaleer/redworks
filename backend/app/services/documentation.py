"""The blueprint read as an ordered document.

The third view of a process: every milestone and activity in activity-number
order, each carrying its details inline. The Discovery Map is for capture and
the diagram is for flow; this is the one a person reads top to bottom, and the
one the print stylesheet turns into the process handbook.

Assembled in a fixed number of queries rather than a request per element,
because a twenty-activity blueprint is a page, not twenty round trips.
"""
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Edge,
    ImprovementArea,
    Milestone,
    Node,
    ProcessMap,
    node_kinds,
    properties as vocabulary,
)
from app.services import details as details_service
from app.services import numbering
from app.services import properties as properties_service


async def read(db: AsyncSession, process_map: ProcessMap) -> dict:
    """The whole blueprint, ordered for reading."""
    nodes = list(
        await db.scalars(
            select(Node)
            .where(Node.map_id == process_map.id)
            .order_by(Node.order_index, Node.created_at, Node.id)
        )
    )
    edges = list(await db.scalars(select(Edge).where(Edge.map_id == process_map.id)))
    milestones = list(
        await db.scalars(
            select(Milestone)
            .where(Milestone.map_id == process_map.id)
            .order_by(Milestone.order_index, Milestone.created_at, Milestone.id)
        )
    )

    activities = [node for node in nodes if node.kind == node_kinds.ACTIVITY]

    # Activity-number order is flow order — the walk the numbers came from —
    # not canvas coordinates and not creation order.
    numbered = {
        entry.node_id: entry
        for entry in numbering.number_activities(nodes, edges)
    }
    reading_order = {
        node_id: position for position, node_id in enumerate(numbered)
    }

    targets = (
        [(vocabulary.MAP, process_map.id)]
        + [(vocabulary.MILESTONE, milestone.id) for milestone in milestones]
        + [(vocabulary.NODE, activity.id) for activity in activities]
    )
    answers = await properties_service.read_many(
        db, targets, process_map.organization_id
    )
    problems = await _problems_by_target(db, process_map.id)
    annotations = _annotations_by_activity(nodes)

    children: dict[uuid.UUID | None, list[Node]] = {}
    for activity in activities:
        children.setdefault(activity.parent_node_id, []).append(activity)

    def ordered(siblings: list[Node]) -> list[Node]:
        return sorted(
            siblings, key=lambda node: reading_order.get(node.id, len(reading_order))
        )

    def activity_json(node: Node) -> dict:
        entry = numbered.get(node.id)
        node_answers = answers.get((vocabulary.NODE, node.id), {})
        return {
            "id": node.id,
            "label": node.label or "Untitled activity",
            "subtype": node.subtype,
            "number": entry.number if entry else "",
            "participant": (node.participant or "").strip() or None,
            "documentation": node.documentation,
            "properties": node_answers,
            "cycle_time": properties_service.cycle_time(node_answers),
            "problems": problems.get((vocabulary.NODE, node.id), []),
            "annotations": annotations.get(node.id, []),
            "linked_map_id": node.linked_map_id,
            "children": [
                activity_json(child) for child in ordered(children.get(node.id, []))
            ],
        }

    top_level = [
        activity for activity in children.get(None, [])
    ]
    by_milestone: dict[uuid.UUID | None, list[Node]] = {}
    for activity in top_level:
        by_milestone.setdefault(activity.milestone_id, []).append(activity)

    def milestone_json(milestone: Milestone) -> dict:
        milestone_answers = answers.get((vocabulary.MILESTONE, milestone.id), {})
        return {
            "id": milestone.id,
            "name": milestone.name,
            "color": milestone.color,
            "description": milestone.description,
            "documentation": milestone.documentation,
            "properties": milestone_answers,
            "problems": problems.get((vocabulary.MILESTONE, milestone.id), []),
            "activities": [
                activity_json(activity)
                for activity in ordered(by_milestone.get(milestone.id, []))
            ],
        }

    map_answers = answers.get((vocabulary.MAP, process_map.id), {})
    return {
        "map_id": process_map.id,
        "name": process_map.name,
        "description": process_map.description,
        "documentation": process_map.documentation,
        "properties": map_answers,
        "problems": problems.get((vocabulary.MAP, process_map.id), []),
        "milestones": [milestone_json(milestone) for milestone in milestones],
        "unassigned": [
            activity_json(activity)
            for activity in ordered(by_milestone.get(None, []))
        ],
    }


async def _problems_by_target(
    db: AsyncSession, map_id: uuid.UUID
) -> dict[tuple[str, uuid.UUID], list[dict]]:
    """Every problem on the map, grouped by the element it is recorded against.

    Rows written before Roadmap 10 carry only ``node_id``; those are problems
    with that activity, exactly as they would be read one element at a time.
    """
    rows = await db.scalars(
        select(ImprovementArea)
        .where(ImprovementArea.map_id == map_id)
        .order_by(ImprovementArea.created_at, ImprovementArea.id)
    )

    grouped: dict[tuple[str, uuid.UUID], list[dict]] = {}
    for problem in rows:
        if problem.target_kind and problem.target_id:
            key = (problem.target_kind, problem.target_id)
        elif problem.node_id:
            key = (vocabulary.NODE, problem.node_id)
        else:
            continue
        grouped.setdefault(key, []).append(details_service.problem_json(problem))
    return grouped


def _annotations_by_activity(nodes: list[Node]) -> dict[uuid.UUID, list[str]]:
    """The notes docked to each activity, in the order they were made."""
    grouped: dict[uuid.UUID, list[str]] = {}
    for node in nodes:
        if node.kind != node_kinds.ANNOTATION or node.attached_to_node_id is None:
            continue
        text = (node.label or "").strip()
        if text:
            grouped.setdefault(node.attached_to_node_id, []).append(text)
    return grouped
