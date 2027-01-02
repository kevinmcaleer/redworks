"""Snapshots: capture, restore, publish.

A snapshot serialises the whole blueprint — milestones, lanes, nodes, edges,
properties, documentation — into one immutable JSONB payload. Element ids ride
along as ``ref`` strings, and restore feeds them back through the canvas
reconciler as ``local_id``s: an element that still exists keeps its id (and
with it its problems, attachments and deep links), and only what was deleted
since the snapshot comes back under a new one.

## Payload versioning

``schema_version`` travels inside every payload. ``upgraded`` lifts an old
payload to the current shape by applying each registered step in order, so a
later chunk that extends the payload registers one upgrade function and every
snapshot ever taken keeps restoring. A payload *newer* than the reader is
refused outright — misreading it would corrupt a blueprint silently, and
"upgrade the server" is an instruction someone can follow.
"""
import uuid
from typing import Callable, Final

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    DecisionRule,
    DecisionTable,
    Edge,
    ElementPropertyValue,
    ImprovementArea,
    Milestone,
    Node,
    Playback,
    ProcessMap,
    PropertyDefinition,
    Snapshot,
    Swimlane,
    User,
    node_kinds,
    properties as vocabulary,
)
from app.schemas.canvas import (
    CanvasEdge,
    CanvasMilestone,
    CanvasNode,
    CanvasSave,
    CanvasSwimlane,
)
from app.schemas.document import StepDocument
from app.services import generation as generation_service
from app.services import canvas as canvas_service
from app.services import step_documents as step_documents_service

CURRENT_SCHEMA_VERSION: Final = 3


def _to_v2(payload: dict) -> dict:
    """v2 (Roadmap 13): nodes carry colours, and the payload carries playbacks.

    Colours need no touch — readers use ``.get`` — but the playback list is
    iterated, so a v1 payload gets the empty one it implicitly had.
    """
    return {**payload, "schema_version": 2, "playbacks": []}


def _to_v3(payload: dict) -> dict:
    """v3 (Roadmap 19): decision tables ride the payload."""
    return {**payload, "schema_version": 3, "decision_tables": []}


#: version -> function lifting a payload from the previous version to it.
UPGRADES: dict[int, Callable[[dict], dict]] = {2: _to_v2, 3: _to_v3}


class SchemaTooNew(Exception):
    """The payload was written by a newer server than the one reading it."""


class SnapshotProtected(Exception):
    """The published snapshot cannot be deleted; unpublish first."""


def upgraded(payload: dict) -> dict:
    """A payload lifted to the current schema, whatever version it was written at."""
    version = int(payload.get("schema_version", 1))
    if version > CURRENT_SCHEMA_VERSION:
        raise SchemaTooNew(
            f"This snapshot was written at schema version {version}; this "
            f"server reads up to {CURRENT_SCHEMA_VERSION}. Upgrade the server "
            "to restore it."
        )
    for step in range(version + 1, CURRENT_SCHEMA_VERSION + 1):
        payload = UPGRADES[step](payload)
    return payload


# ------------------------------------------------------------------ capture


async def capture(db: AsyncSession, process_map: ProcessMap) -> dict:
    """The whole blueprint, as one JSON document."""
    swimlanes = list(
        await db.scalars(
            select(Swimlane)
            .where(Swimlane.map_id == process_map.id)
            .order_by(Swimlane.order_index, Swimlane.created_at, Swimlane.id)
        )
    )
    milestones = list(
        await db.scalars(
            select(Milestone)
            .where(Milestone.map_id == process_map.id)
            .order_by(Milestone.order_index, Milestone.created_at, Milestone.id)
        )
    )
    nodes = list(
        await db.scalars(
            select(Node)
            .where(Node.map_id == process_map.id)
            .order_by(Node.order_index, Node.created_at, Node.id)
        )
    )
    edges = list(
        await db.scalars(
            select(Edge)
            .where(Edge.map_id == process_map.id)
            .order_by(Edge.created_at, Edge.id)
        )
    )

    playbacks = list(
        await db.scalars(
            select(Playback)
            .where(Playback.map_id == process_map.id)
            .order_by(Playback.order_index, Playback.created_at, Playback.id)
        )
    )

    target_ids = (
        {process_map.id}
        | {milestone.id for milestone in milestones}
        | {node.id for node in nodes}
    )
    values = list(
        await db.scalars(
            select(ElementPropertyValue)
            .where(ElementPropertyValue.target_id.in_(target_ids))
            .order_by(ElementPropertyValue.position, ElementPropertyValue.id)
        )
    )
    definitions = {
        definition.id: definition
        for definition in await db.scalars(select(PropertyDefinition))
    }
    documents = await step_documents_service.read(db, [node.id for node in nodes])

    return {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "map": {
            "name": process_map.name,
            "description": process_map.description,
            "documentation": process_map.documentation,
            "show_numbering": process_map.show_numbering,
            "lane_order": process_map.lane_order,
            "procedure": process_map.procedure,
        },
        "swimlanes": [
            {
                "ref": str(lane.id),
                "name": lane.name,
                "role": lane.role,
                "color": lane.color,
                "order_index": lane.order_index,
            }
            for lane in swimlanes
        ],
        "milestones": [
            {
                "ref": str(milestone.id),
                "name": milestone.name,
                "color": milestone.color,
                "order_index": milestone.order_index,
                "description": milestone.description,
                "documentation": milestone.documentation,
            }
            for milestone in milestones
        ],
        "nodes": [
            {
                "ref": str(node.id),
                "kind": node.kind,
                "subtype": node.subtype,
                "label": node.label,
                "description": node.description,
                "participant": node.participant,
                "custom_number": node.custom_number,
                "color": node.color,
                "position_x": node.position_x,
                "position_y": node.position_y,
                "width": node.width,
                "height": node.height,
                "order_index": node.order_index,
                "pinned": node.pinned,
                "data": node.data or {},
                "documentation": node.documentation,
                "swimlane_ref": str(node.swimlane_id) if node.swimlane_id else None,
                "milestone_ref": str(node.milestone_id) if node.milestone_id else None,
                "parent_ref": str(node.parent_node_id) if node.parent_node_id else None,
                "attached_ref": (
                    str(node.attached_to_node_id) if node.attached_to_node_id else None
                ),
                "linked_map_id": (
                    str(node.linked_map_id) if node.linked_map_id else None
                ),
                "documents": [
                    said.model_dump(mode="json") for said in documents.get(node.id, [])
                ],
            }
            for node in nodes
        ],
        "edges": [
            {
                "ref": str(edge.id),
                "source_ref": str(edge.source_node_id),
                "target_ref": str(edge.target_node_id),
                "label": edge.label,
                "edge_type": edge.edge_type,
                "waypoints": edge.waypoints or [],
                "source_handle": edge.source_handle,
                "target_handle": edge.target_handle,
            }
            for edge in edges
        ],
        "playbacks": [
            {
                "name": playback.name,
                "description": playback.description,
                "path": playback.path or {},
                "order_index": playback.order_index,
            }
            for playback in playbacks
        ],
        "decision_tables": await _capture_decision_tables(db, process_map),
        "properties": [
            {
                "target_kind": value.target_kind,
                "target_ref": str(value.target_id),
                "key": definitions[value.definition_id].key,
                # Recorded now, while the definition is in hand: a one-entry
                # list must read back as a list, exactly as the live view says it.
                "list": definitions[value.definition_id].value_type
                == vocabulary.TEXT_LIST,
                "position": value.position,
                "value_text": value.value_text,
                "value_number": value.value_number,
                "value_date": (
                    value.value_date.isoformat() if value.value_date else None
                ),
            }
            for value in values
            if value.definition_id in definitions
        ],
    }


async def _capture_decision_tables(
    db: AsyncSession, process_map: ProcessMap
) -> list[dict]:
    tables = list(
        await db.scalars(
            select(DecisionTable).where(DecisionTable.map_id == process_map.id)
        )
    )
    captured = []
    for table in tables:
        rules = await db.scalars(
            select(DecisionRule)
            .where(DecisionRule.table_id == table.id)
            .order_by(DecisionRule.order_index, DecisionRule.id)
        )
        captured.append(
            {
                "node_ref": str(table.node_id),
                "name": table.name,
                "output_name": table.output_name,
                "columns": table.columns,
                "rules": [
                    {
                        "considerations": rule.considerations,
                        "conclusion": rule.conclusion,
                        "is_exception": rule.is_exception,
                    }
                    for rule in rules
                ],
            }
        )
    return captured


async def create(
    db: AsyncSession, process_map: ProcessMap, name: str, user: User
) -> Snapshot:
    """Take a named, immutable snapshot of the blueprint as it stands."""
    if process_map.artifact_type == "process":
        await generation_service.ensure_diagram(db, process_map)
    last = await db.scalar(
        select(func.max(Snapshot.version)).where(Snapshot.map_id == process_map.id)
    )
    snapshot = Snapshot(
        map_id=process_map.id,
        name=name.strip() or f"Version {(last or 0) + 1}",
        version=(last or 0) + 1,
        created_by=user.id,
        schema_version=CURRENT_SCHEMA_VERSION,
        payload=await capture(db, process_map),
    )
    db.add(snapshot)
    # A snapshot is a change to the blueprint's history, so it moves the
    # version counter like any other change — an editor mid-edit finds out.
    process_map.version += 1
    await db.flush()
    return snapshot


async def for_map(db: AsyncSession, map_id: uuid.UUID) -> list[Snapshot]:
    rows = await db.scalars(
        select(Snapshot)
        .where(Snapshot.map_id == map_id)
        .order_by(Snapshot.version.desc())
    )
    return list(rows)


# ------------------------------------------------------------------ restore


async def restore(
    db: AsyncSession, process_map: ProcessMap, snapshot: Snapshot
) -> None:
    """Make the working version the snapshot's content again.

    Goes through the canvas reconciler rather than truncate-and-insert, so
    every element that still exists keeps its id — and with it the problems,
    attachments and deep links that point at it.
    """
    payload = upgraded(dict(snapshot.payload))
    await apply_payload(db, process_map, payload)


def reminted(payload: dict) -> dict:
    """The same blueprint under entirely fresh element ids.

    Applying a payload to a *different* map must not reuse the source's ids —
    the reconciler would try to revive them and collide with rows that still
    exist. Every internal ref is re-minted consistently; ``linked_map_id`` is
    left alone, because it points at other blueprints, not into this one.
    """
    fresh: dict[str, str] = {}

    def mint(ref):
        if not ref:
            return ref
        if ref not in fresh:
            fresh[ref] = str(uuid.uuid4())
        return fresh[ref]

    minted = dict(payload)
    minted["swimlanes"] = [
        {**lane, "ref": mint(lane["ref"])} for lane in payload.get("swimlanes", [])
    ]
    minted["milestones"] = [
        {**entry, "ref": mint(entry["ref"])} for entry in payload.get("milestones", [])
    ]
    minted["decision_tables"] = [
        {**table, "node_ref": mint(table.get("node_ref"))}
        for table in payload.get("decision_tables", [])
    ]
    minted["nodes"] = [
        {
            **node,
            "data": _copied_data(node, mint),
            "ref": mint(node["ref"]),
            "swimlane_ref": mint(node.get("swimlane_ref")),
            "milestone_ref": mint(node.get("milestone_ref")),
            "parent_ref": mint(node.get("parent_ref")),
            "attached_ref": mint(node.get("attached_ref")),
        }
        for node in payload.get("nodes", [])
    ]
    minted["edges"] = [
        {
            **edge,
            "ref": mint(edge["ref"]),
            "source_ref": mint(edge["source_ref"]),
            "target_ref": mint(edge["target_ref"]),
        }
        for edge in payload.get("edges", [])
    ]
    minted["properties"] = [
        {**entry, "target_ref": mint(entry["target_ref"])}
        if entry.get("target_kind") != vocabulary.MAP
        else dict(entry)
        for entry in payload.get("properties", [])
    ]
    minted["playbacks"] = [
        {
            **entry,
            "path": {
                **(entry.get("path") or {}),
                "steps": [
                    mint(step) for step in (entry.get("path") or {}).get("steps", [])
                ],
            },
        }
        for entry in payload.get("playbacks", [])
    ]
    return minted


def _copied_data(node: dict, mint) -> dict:
    """A step's data on a copy: where it goes follows it, and it knows its source."""
    data = {**(node.get("data") or {}), node_kinds.COPIED_FROM: node["ref"]}
    for key in (node_kinds.NO_TO, node_kinds.THEN_TO):
        if data.get(key) and data[key] != node_kinds.THE_END:
            data[key] = mint(data[key])
    return data


async def apply_payload(
    db: AsyncSession,
    process_map: ProcessMap,
    payload: dict,
    *,
    keep_name: bool = False,
) -> None:
    """Make a map's content match a payload. Restore and copy both land here.

    ``keep_name`` is for copies: the payload says what the *source* was
    called, and a copy adopting that name would collide with it.
    """
    save = CanvasSave(
        version=process_map.version,
        swimlanes=[
            CanvasSwimlane(
                local_id=lane["ref"],
                name=lane["name"],
                role=lane.get("role"),
                color=lane.get("color"),
                order_index=lane.get("order_index", 0),
            )
            for lane in payload["swimlanes"]
        ],
        milestones=[
            CanvasMilestone(
                local_id=milestone["ref"],
                name=milestone["name"],
                color=milestone.get("color"),
                order_index=milestone.get("order_index", 0),
            )
            for milestone in payload["milestones"]
        ],
        nodes=[
            CanvasNode(
                local_id=node["ref"],
                kind=node["kind"],
                subtype=node["subtype"],
                label=node.get("label"),
                description=node.get("description"),
                participant=node.get("participant"),
                custom_number=node.get("custom_number"),
                color=node.get("color"),
                position_x=node["position_x"],
                position_y=node["position_y"],
                width=node.get("width"),
                height=node.get("height"),
                order_index=node.get("order_index", 0),
                pinned=node.get("pinned", False),
                data=node.get("data") or {},
                swimlane_local_id=node.get("swimlane_ref"),
                milestone_local_id=node.get("milestone_ref"),
                parent_local_id=node.get("parent_ref"),
                attached_to_local_id=node.get("attached_ref"),
                linked_map_id=node.get("linked_map_id"),
            )
            for node in payload["nodes"]
        ],
        edges=[
            CanvasEdge(
                local_id=edge["ref"],
                source_local_id=edge["source_ref"],
                target_local_id=edge["target_ref"],
                label=edge.get("label"),
                edge_type=edge.get("edge_type", "default"),
                waypoints=edge.get("waypoints") or [],
                source_handle=edge.get("source_handle"),
                target_handle=edge.get("target_handle"),
            )
            for edge in payload["edges"]
        ],
    )
    result = await canvas_service.save_canvas(db, process_map.id, save)

    fields = payload["map"]
    if not keep_name:
        process_map.name = fields["name"]
    process_map.description = fields.get("description")
    process_map.documentation = fields.get("documentation")
    process_map.show_numbering = fields.get("show_numbering", False)
    process_map.lane_order = fields.get("lane_order", [])
    process_map.procedure = fields.get("procedure", {})

    for entry in payload["milestones"]:
        row = await db.get(Milestone, result.milestone_ids[entry["ref"]])
        row.description = entry.get("description")
        row.documentation = entry.get("documentation")

    for entry in payload["nodes"]:
        row = await db.get(Node, result.node_ids[entry["ref"]])
        row.documentation = entry.get("documentation")
        await step_documents_service.write(
            db, process_map.organization_id, row.id,
            [StepDocument(**said) for said in entry.get("documents", [])],
        )

    await _restore_properties(db, process_map, payload, result)
    await _restore_playbacks(db, process_map, payload, result)
    await _restore_decision_tables(db, process_map, payload, result)
    await db.flush()


async def _restore_decision_tables(db, process_map, payload: dict, result) -> None:
    existing = list(
        await db.scalars(
            select(DecisionTable).where(DecisionTable.map_id == process_map.id)
        )
    )
    for table in existing:
        await db.delete(table)
    await db.flush()

    for entry in payload.get("decision_tables", []):
        node_id = result.node_ids.get(entry.get("node_ref"))
        if node_id is None:
            continue
        table = DecisionTable(
            map_id=process_map.id,
            node_id=node_id,
            name=entry.get("name", ""),
            output_name=entry.get("output_name", "Conclusion"),
            columns=entry.get("columns", []),
        )
        db.add(table)
        await db.flush()
        for index, rule in enumerate(entry.get("rules", [])):
            db.add(
                DecisionRule(
                    table_id=table.id,
                    considerations=rule.get("considerations", {}),
                    conclusion=rule.get("conclusion", ""),
                    is_exception=bool(rule.get("is_exception", False)),
                    order_index=index,
                )
            )


async def _restore_playbacks(db, process_map, payload: dict, result) -> None:
    """The snapshot's playbacks replace the working set.

    Step ids are mapped through the restore's ref resolution, so a playback
    keeps pointing at its elements even where one came back under a new id.
    """
    await db.execute(delete(Playback).where(Playback.map_id == process_map.id))

    for index, entry in enumerate(payload.get("playbacks", [])):
        path = dict(entry.get("path") or {})
        path["steps"] = [
            str(result.node_ids[step])
            for step in path.get("steps", [])
            if step in result.node_ids
        ]
        db.add(
            Playback(
                map_id=process_map.id,
                name=entry["name"],
                description=entry.get("description"),
                path=path,
                order_index=entry.get("order_index", index),
            )
        )


async def _restore_properties(db, process_map, payload: dict, result) -> None:
    """Replace every documented answer with the snapshot's.

    Raw rows rather than the properties service: restore is not someone typing,
    so enumerated validation and glossary capture do not apply — the snapshot
    said it, and the snapshot is the authority being restored.
    """
    resolve: dict[str, uuid.UUID] = {str(process_map.id): process_map.id}
    resolve.update({ref: row_id for ref, row_id in result.milestone_ids.items()})
    resolve.update({ref: row_id for ref, row_id in result.node_ids.items()})

    def target_for(entry: dict) -> uuid.UUID | None:
        # Map-level answers always belong to the map being written — resolved
        # by kind, not by ref, so a payload copied from another blueprint
        # still lands its process properties.
        if entry.get("target_kind") == vocabulary.MAP:
            return process_map.id
        return resolve.get(entry.get("target_ref"))

    await db.execute(
        delete(ElementPropertyValue).where(
            ElementPropertyValue.target_id.in_(set(resolve.values()))
        )
    )

    definitions = {
        definition.key: definition
        for definition in await db.scalars(
            select(PropertyDefinition).where(
                (PropertyDefinition.organization_id.is_(None))
                | (PropertyDefinition.organization_id == process_map.organization_id)
            )
        )
    }

    from datetime import date

    for entry in payload.get("properties", []):
        definition = definitions.get(entry.get("key"))
        target_id = target_for(entry)
        # A property or element that no longer exists has nowhere to restore
        # to; the rest of the snapshot restores around it.
        if definition is None or target_id is None:
            continue
        db.add(
            ElementPropertyValue(
                target_kind=entry["target_kind"],
                target_id=target_id,
                definition_id=definition.id,
                position=entry.get("position", 0),
                value_text=entry.get("value_text"),
                value_number=entry.get("value_number"),
                value_date=(
                    date.fromisoformat(entry["value_date"])
                    if entry.get("value_date")
                    else None
                ),
            )
        )


async def free_name(
    db: AsyncSession, organization_id: uuid.UUID, base: str
) -> str:
    """A map name the organisation is not already using: "X (copy)", "X (copy 2)"…"""
    taken = set(
        await db.scalars(
            select(ProcessMap.name).where(
                ProcessMap.organization_id == organization_id
            )
        )
    )
    if base not in taken:
        return base
    candidate = f"{base} (copy)"
    attempt = 2
    while candidate in taken:
        candidate = f"{base} (copy {attempt})"
        attempt += 1
    return candidate


async def duplicate_map(
    db: AsyncSession,
    source: ProcessMap,
    *,
    name: str,
    space_id: uuid.UUID | None,
    created_by: uuid.UUID,
    current_state_id: uuid.UUID | None = None,
) -> ProcessMap:
    """A full copy of a blueprint — elements, properties, colours, playbacks,
    problems.

    Capture-and-apply rather than row-by-row cloning: the snapshot payload is
    already the complete description of a blueprint, and one copier means copy
    and restore can never disagree about what "everything" is. Ids are
    re-minted so the copy shares nothing with the original.
    """
    original = await capture(db, source)
    payload = reminted(original)

    copy = ProcessMap(
        organization_id=source.organization_id,
        created_by=created_by,
        name=name,
        description=source.description,
        space_id=space_id,
        show_numbering=source.show_numbering,
        current_state_id=current_state_id,
    )
    db.add(copy)
    await db.flush()

    await apply_payload(db, copy, payload, keep_name=True)
    moved = {source.id: copy.id}
    for kind in ("nodes", "milestones"):
        for before, after in zip(original[kind], payload[kind]):
            moved[uuid.UUID(before["ref"])] = uuid.UUID(after["ref"])
    await _copy_problems(db, source, copy, moved)
    return copy


async def _copy_problems(
    db: AsyncSession,
    source: ProcessMap,
    copy: ProcessMap,
    moved: dict[uuid.UUID, uuid.UUID],
) -> None:
    """Problems are not in a snapshot, so a copy has to bring them itself.

    ``moved`` is what each element of the source is called on the copy.
    """
    problems = await db.scalars(
        select(ImprovementArea).where(ImprovementArea.map_id == source.id)
    )
    for problem in problems:
        node_id = moved.get(problem.node_id)
        target_id = moved.get(problem.target_id)
        # Left behind by an element that was deleted: there is nowhere to put it.
        if node_id is None and target_id is None:
            continue
        db.add(
            ImprovementArea(
                map_id=copy.id,
                node_id=node_id,
                target_kind=problem.target_kind,
                target_id=target_id,
                created_by=problem.created_by,
                title=problem.title,
                description=problem.description,
                priority=problem.priority,
                status=problem.status,
                severity=problem.severity,
                frequency=problem.frequency,
                copied_from_id=problem.id,
                created_at=problem.created_at,
            )
        )
    await db.flush()


# ------------------------------------------------------------------ publish


async def publish(
    db: AsyncSession, process_map: ProcessMap, snapshot: Snapshot
) -> None:
    """Make this snapshot the version viewers see."""
    process_map.published_snapshot_id = snapshot.id
    process_map.status = "published"
    await db.flush()


async def unpublish(db: AsyncSession, process_map: ProcessMap) -> None:
    """Take the blueprint back out of viewers' sight entirely."""
    process_map.published_snapshot_id = None
    if process_map.status == "published":
        process_map.status = "draft"
    await db.flush()


async def remove(
    db: AsyncSession, process_map: ProcessMap, snapshot: Snapshot
) -> None:
    if process_map.published_snapshot_id == snapshot.id:
        raise SnapshotProtected(
            "This snapshot is the published version. Unpublish it first."
        )
    await db.delete(snapshot)
    await db.flush()


async def published_snapshot(
    db: AsyncSession, process_map: ProcessMap
) -> Snapshot | None:
    if process_map.published_snapshot_id is None:
        return None
    return await db.get(Snapshot, process_map.published_snapshot_id)


# -------------------------------------------------------------- materialize


class Materialized:
    """A snapshot as transient model objects, for the read builders.

    Real ``Node``/``Edge``/``Milestone``/``Swimlane`` instances that are never
    added to the session: every service that renders — layout, mermaid,
    numbering — reads plain attributes, so the published views run through
    exactly the code the live ones do.
    """

    __slots__ = (
        "name",
        "description",
        "documentation",
        "show_numbering",
        "swimlanes",
        "milestones",
        "nodes",
        "edges",
        "answers",
        "documents",
        "playbacks",
    )

    def __init__(self, **parts) -> None:
        for slot in self.__slots__:
            setattr(self, slot, parts[slot])


def materialize(process_map: ProcessMap, snapshot: Snapshot) -> Materialized:
    payload = upgraded(dict(snapshot.payload))
    stamp = snapshot.created_at

    def common(row) -> None:
        row.created_at = stamp
        row.updated_at = stamp

    swimlanes = []
    for lane in payload["swimlanes"]:
        row = Swimlane(
            id=uuid.UUID(lane["ref"]),
            map_id=process_map.id,
            name=lane["name"],
            role=lane.get("role"),
            color=lane.get("color"),
            order_index=lane.get("order_index", 0),
        )
        common(row)
        swimlanes.append(row)

    milestones = []
    for entry in payload["milestones"]:
        row = Milestone(
            id=uuid.UUID(entry["ref"]),
            map_id=process_map.id,
            name=entry["name"],
            color=entry.get("color"),
            order_index=entry.get("order_index", 0),
            description=entry.get("description"),
            documentation=entry.get("documentation"),
        )
        common(row)
        milestones.append(row)

    nodes = []
    for entry in payload["nodes"]:
        row = Node(
            id=uuid.UUID(entry["ref"]),
            map_id=process_map.id,
            kind=entry["kind"],
            subtype=entry["subtype"],
            label=entry.get("label"),
            description=entry.get("description"),
            participant=entry.get("participant"),
            custom_number=entry.get("custom_number"),
            color=entry.get("color"),
            position_x=entry["position_x"],
            position_y=entry["position_y"],
            width=entry.get("width"),
            height=entry.get("height"),
            order_index=entry.get("order_index", 0),
            pinned=entry.get("pinned", False),
            data=entry.get("data") or {},
            documentation=entry.get("documentation"),
            swimlane_id=_ref(entry.get("swimlane_ref")),
            milestone_id=_ref(entry.get("milestone_ref")),
            parent_node_id=_ref(entry.get("parent_ref")),
            attached_to_node_id=_ref(entry.get("attached_ref")),
            linked_map_id=_ref(entry.get("linked_map_id")),
        )
        common(row)
        nodes.append(row)

    edges = []
    for entry in payload["edges"]:
        row = Edge(
            id=uuid.UUID(entry["ref"]),
            map_id=process_map.id,
            source_node_id=uuid.UUID(entry["source_ref"]),
            target_node_id=uuid.UUID(entry["target_ref"]),
            label=entry.get("label"),
            edge_type=entry.get("edge_type", "default"),
            waypoints=entry.get("waypoints") or [],
            source_handle=entry.get("source_handle"),
            target_handle=entry.get("target_handle"),
        )
        common(row)
        edges.append(row)

    return Materialized(
        name=payload["map"]["name"],
        description=payload["map"].get("description"),
        documentation=payload["map"].get("documentation"),
        show_numbering=payload["map"].get("show_numbering", False),
        swimlanes=swimlanes,
        milestones=milestones,
        nodes=nodes,
        edges=edges,
        answers=_answers_from(payload, process_map),
        documents=documents_by_node(payload),
        playbacks=payload.get("playbacks", []),
    )


def documents_by_node(payload: dict) -> dict[uuid.UUID, list[StepDocument]]:
    """What each step of a payload did to documents. Older payloads say nothing."""
    return {
        uuid.UUID(entry["ref"]): [
            StepDocument(**said) for said in entry.get("documents", [])
        ]
        for entry in payload["nodes"]
    }


def _ref(value: str | None) -> uuid.UUID | None:
    return uuid.UUID(value) if value else None


def _answers_from(
    payload: dict, process_map: ProcessMap
) -> dict[tuple[str, uuid.UUID], dict]:
    """Payload property rows as ``read_all``-shaped answers per target.

    The payload records list-ness per row (a one-entry list must read back as
    a list); rows written before that flag existed fall back to counting
    positions, which only mistakes single-entry lists.
    """
    grouped: dict[tuple[str, uuid.UUID], dict] = {}
    counts: dict[tuple, int] = {}
    for entry in payload.get("properties", []):
        counts[(entry["target_ref"], entry["key"])] = max(
            counts.get((entry["target_ref"], entry["key"]), 0),
            entry.get("position", 0) + 1,
        )

    for entry in payload.get("properties", []):
        target_ref = entry["target_ref"]
        target_id = (
            process_map.id if target_ref == str(process_map.id) else uuid.UUID(target_ref)
        )
        target = (entry["target_kind"], target_id)
        value = (
            entry.get("value_number")
            if entry.get("value_number") is not None
            else entry.get("value_date") or entry.get("value_text")
        )
        answers = grouped.setdefault(target, {})
        key = entry["key"]
        if entry.get("list", counts[(target_ref, key)] > 1):
            answers.setdefault(key, []).append(value)
        else:
            answers[key] = value
    return grouped
