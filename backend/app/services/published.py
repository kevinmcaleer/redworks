"""The published views: every read surface, served from a snapshot.

Viewers only ever see published versions, and an editor in View mode sees
exactly what a viewer would. Both land here: the snapshot is materialised into
transient model objects and pushed through the same layout, numbering and
mermaid code the live views use, so "identical on every view" is a property of
the code path rather than a promise.
"""
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ProcessMap, Snapshot, node_kinds, properties as vocabulary
from app.schemas import (
    CanvasRead,
    DiscoveryActivity,
    DiscoveryMilestone,
    DiscoveryRead,
    GridGeometry,
    NodeRead,
)
from app.services import layout as layout_service
from app.services import mermaid as mermaid_service
from app.services import numbering
from app.services import properties as properties_service
from app.services.flow import is_hand_made
from app.services.snapshots import Materialized, materialize


def canvas_read(process_map: ProcessMap, snapshot: Snapshot) -> CanvasRead:
    """The diagram, as the snapshot recorded it.

    Problem markers are absent deliberately: problems live with the working
    version — they are what editing fixes — and painting today's problems onto
    yesterday's published diagram would claim the snapshot recorded them.
    """
    view = materialize(process_map, snapshot)
    return CanvasRead(
        map_id=process_map.id,
        version=snapshot.version,
        grid=GridGeometry(
            column_width=layout_service.COLUMN_WIDTH,
            lane_height=layout_service.lane_height_for(
                view.nodes, view.milestones, view.swimlanes
            ),
            node_width=layout_service.NODE_WIDTH,
            node_height=layout_service.NODE_HEIGHT,
            stack_spacing=layout_service.STACK_SPACING,
            event_size=layout_service.EVENT_SIZE,
        ),
        swimlanes=view.swimlanes,
        milestones=view.milestones,
        nodes=[NodeRead.model_validate(node) for node in view.nodes],
        edges=view.edges,
    )


def discovery_read(process_map: ProcessMap, snapshot: Snapshot) -> DiscoveryRead:
    view = materialize(process_map, snapshot)
    activities = [
        node for node in view.nodes if node.kind == node_kinds.ACTIVITY
    ]
    by_parent: dict = {}
    for node in activities:
        by_parent.setdefault(node.parent_node_id, []).append(node)

    def to_activity(node) -> DiscoveryActivity:
        return DiscoveryActivity(
            id=node.id,
            label=node.label or "",
            description=node.description,
            participant=node.participant,
            systems=view.answers.get((vocabulary.NODE, node.id), {}).get(
                vocabulary.SYSTEMS, []
            ),
            documents=view.documents.get(node.id, []),
            subtype=node.subtype,
            linked_map_id=node.linked_map_id,
            data=node.data,
            children=[
                to_activity(child) for child in by_parent.get(node.id, [])
            ],
        )

    def roots_in(milestone_id) -> list[DiscoveryActivity]:
        return [
            to_activity(node)
            for node in by_parent.get(None, [])
            if node.milestone_id == milestone_id
        ]

    return DiscoveryRead(
        map_id=process_map.id,
        version=snapshot.version,
        milestones=[
            DiscoveryMilestone(
                id=milestone.id,
                name=milestone.name,
                color=milestone.color,
                activities=roots_in(milestone.id),
            )
            for milestone in view.milestones
        ],
        unassigned=roots_in(None),
        lane_order=snapshot.payload["map"].get("lane_order", []),
        procedure=snapshot.payload["map"].get("procedure", {}),
        hand_drawn=is_hand_made(view.nodes, view.edges),
    )


def mermaid(process_map: ProcessMap, snapshot: Snapshot, view_name: str) -> str:
    view = materialize(process_map, snapshot)
    if view_name == "discovery":
        return mermaid_service.generate_discovery_mermaid(view.milestones, view.nodes)
    return mermaid_service.generate_mermaid(view.nodes, view.edges)


async def documentation_read(
    db: AsyncSession, process_map: ProcessMap, snapshot: Snapshot
) -> dict:
    """The Documentation view, from the snapshot — same shape as the live one.

    Property answers come from the payload; the definitions the organisation
    currently shows decide which of them appear, exactly as they do live.
    """
    view = materialize(process_map, snapshot)
    visible = {
        definition.key
        for definition in await properties_service.definitions(
            db, process_map.organization_id
        )
    }

    activities = [node for node in view.nodes if node.kind == node_kinds.ACTIVITY]
    numbered = {
        entry.node_id: entry
        for entry in numbering.number_activities(view.nodes, view.edges)
    }
    reading_order = {
        node_id: position for position, node_id in enumerate(numbered)
    }

    annotations: dict[uuid.UUID, list[str]] = {}
    for node in view.nodes:
        if node.kind == node_kinds.ANNOTATION and node.attached_to_node_id:
            text = (node.label or "").strip()
            if text:
                annotations.setdefault(node.attached_to_node_id, []).append(text)

    def answers_for(kind: str, target_id: uuid.UUID, participant=None) -> dict:
        answers = {
            key: value
            for key, value in view.answers.get((kind, target_id), {}).items()
            if key in visible
        }
        cleaned = (participant or "").strip()
        if kind == vocabulary.NODE and cleaned and vocabulary.PARTICIPANTS in visible:
            answers[vocabulary.PARTICIPANTS] = [cleaned]
        return answers

    children: dict = {}
    for activity in activities:
        children.setdefault(activity.parent_node_id, []).append(activity)

    def ordered(siblings) -> list:
        return sorted(
            siblings, key=lambda node: reading_order.get(node.id, len(reading_order))
        )

    def activity_json(node) -> dict:
        entry = numbered.get(node.id)
        answers = answers_for(vocabulary.NODE, node.id, node.participant)
        return {
            "id": node.id,
            "label": node.label or "Untitled activity",
            "subtype": node.subtype,
            "number": entry.number if entry else "",
            "participant": (node.participant or "").strip() or None,
            "documentation": node.documentation,
            "properties": answers,
            "cycle_time": properties_service.cycle_time(answers),
            "problems": [],
            "annotations": annotations.get(node.id, []),
            "linked_map_id": node.linked_map_id,
            "children": [
                activity_json(child) for child in ordered(children.get(node.id, []))
            ],
        }

    by_milestone: dict = {}
    for activity in children.get(None, []):
        by_milestone.setdefault(activity.milestone_id, []).append(activity)

    return {
        "map_id": process_map.id,
        "name": view.name,
        "description": view.description,
        "documentation": view.documentation,
        "properties": answers_for(vocabulary.MAP, process_map.id),
        "problems": [],
        "milestones": [
            {
                "id": milestone.id,
                "name": milestone.name,
                "color": milestone.color,
                "description": milestone.description,
                "documentation": milestone.documentation,
                "properties": answers_for(vocabulary.MILESTONE, milestone.id),
                "problems": [],
                "activities": [
                    activity_json(activity)
                    for activity in ordered(by_milestone.get(milestone.id, []))
                ],
            }
            for milestone in view.milestones
        ],
        "unassigned": [
            activity_json(activity)
            for activity in ordered(by_milestone.get(None, []))
        ],
    }


def details_read(
    process_map: ProcessMap,
    snapshot: Snapshot,
    target_kind: str,
    target_id: uuid.UUID,
) -> dict | None:
    """One element's details, as published. None if the snapshot has no such element.

    Problems and attachments are absent: they belong to the working version.
    """
    view = materialize(process_map, snapshot)
    name = None
    participant = None

    if target_kind == vocabulary.MAP and target_id == process_map.id:
        name = view.name
        documentation = view.documentation
    elif target_kind == vocabulary.MILESTONE:
        milestone = next(
            (entry for entry in view.milestones if entry.id == target_id), None
        )
        if milestone is None:
            return None
        name, documentation = milestone.name, milestone.documentation
    elif target_kind == vocabulary.NODE:
        node = next((entry for entry in view.nodes if entry.id == target_id), None)
        if node is None:
            return None
        name = node.label or "Untitled element"
        documentation = node.documentation
        participant = node.participant
    else:
        return None

    answers = dict(view.answers.get((target_kind, target_id), {}))
    cleaned = (participant or "").strip()
    if cleaned:
        answers[vocabulary.PARTICIPANTS] = [cleaned]

    return {
        "target_kind": target_kind,
        "target_id": target_id,
        "name": name,
        "properties": answers,
        "cycle_time": properties_service.cycle_time(answers),
        "documentation": documentation,
        "problems": [],
        "attachments": [],
    }


__all__ = [
    "Materialized",
    "canvas_read",
    "details_read",
    "discovery_read",
    "documentation_read",
    "mermaid",
]
