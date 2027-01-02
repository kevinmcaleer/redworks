"""The discovery map: reading and saving a process as an outline.

The discovery map and the process diagram are two views of one set of
activities, not two documents. So a save here reconciles by identity rather
than replacing: an activity that already exists keeps its id, and with it the
diagram position, the edges attached to it and anything else that references
it. Only what the outline actually governs — label, milestone, parent, order —
is written.

Two rules are worth stating because they are what stop this view quietly
destroying the other one:

* **Only activities are governed.** Gateways and events never appear in the
  outline, so an outline save may not delete them.
* **Nothing is deleted for being invisible.** Activities with no milestone are
  read back under ``unassigned`` and expected to be sent again. An activity is
  deleted only when the client had it and left it out.
"""
import uuid

from fastapi import HTTPException, status
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Edge,
    ImprovementArea,
    Milestone,
    Node,
    ProcessMap,
    node_kinds,
    properties,
)
from app.schemas.discovery import (
    DiscoveryActivity,
    DiscoveryMilestone,
    DiscoveryRead,
    DiscoverySave,
    DiscoverySaveResult,
)
from app.services import details as details_service
from app.services import flow as flow_service
from app.services import glossary as glossary_service
from app.services import properties as properties_service
from app.services import step_documents as step_documents_service
from app.services.outline_sync import OutlineSync

# Where a newly captured activity lands on the diagram. The discovery map has
# no coordinates of its own, but position_x/y are not nullable and stacking
# every new activity at the origin would make the diagram view look broken.
# Roadmap 06 (#26) replaces this with real auto-layout.
COLUMN_WIDTH = 260
ROW_HEIGHT = 120
INDENT_WIDTH = 40


async def _activities(db: AsyncSession, map_id: uuid.UUID) -> list[Node]:
    rows = await db.scalars(
        select(Node)
        .where(Node.map_id == map_id, Node.kind == node_kinds.ACTIVITY)
        .order_by(Node.order_index, Node.created_at, Node.id)
    )
    return list(rows)


async def _milestones(db: AsyncSession, map_id: uuid.UUID) -> list[Milestone]:
    rows = await db.scalars(
        select(Milestone)
        .where(Milestone.map_id == map_id)
        .order_by(Milestone.order_index, Milestone.created_at, Milestone.id)
    )
    return list(rows)


def _to_activity(
    node: Node, by_parent: dict, systems: dict, documents: dict
) -> DiscoveryActivity:
    return DiscoveryActivity(
        id=node.id,
        label=node.label or "",
        description=node.description,
        participant=node.participant,
        systems=systems.get(node.id, []),
        documents=documents.get(node.id, []),
        subtype=node.subtype,
        linked_map_id=node.linked_map_id,
        data=node.data,
        children=[
            _to_activity(child, by_parent, systems, documents)
            for child in by_parent.get(node.id, [])
        ],
    )


def _group_by_parent(nodes: list[Node]) -> dict:
    grouped: dict = {}
    for node in nodes:
        grouped.setdefault(node.parent_node_id, []).append(node)
    return grouped


async def _systems(
    db: AsyncSession, process_map: ProcessMap, node_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[str]]:
    """The systems each step is done in, one query for the whole outline."""
    answers = await properties_service.read_many(
        db, [(properties.NODE, node_id) for node_id in node_ids],
        process_map.organization_id,
    )
    return {
        node_id: given.get(properties.SYSTEMS, [])
        for (_, node_id), given in answers.items()
    }


async def _is_hand_drawn(db: AsyncSession, map_id: uuid.UUID) -> bool:
    nodes = list(await db.scalars(select(Node).where(Node.map_id == map_id)))
    edges = list(await db.scalars(select(Edge).where(Edge.map_id == map_id)))
    return flow_service.is_hand_made(nodes, edges)


async def load_discovery(db: AsyncSession, process_map: ProcessMap) -> DiscoveryRead:
    """Read the outline: milestones in order, each with its activity tree."""
    milestones = await _milestones(db, process_map.id)
    activities = await _activities(db, process_map.id)
    by_parent = _group_by_parent(activities)
    node_ids = [node.id for node in activities]
    systems = await _systems(db, process_map, node_ids)
    documents = await step_documents_service.read(db, node_ids)

    def roots_in(milestone_id: uuid.UUID | None) -> list[DiscoveryActivity]:
        return [
            _to_activity(node, by_parent, systems, documents)
            for node in by_parent.get(None, [])
            if node.milestone_id == milestone_id
        ]

    return DiscoveryRead(
        map_id=process_map.id,
        version=process_map.version,
        milestones=[
            DiscoveryMilestone(
                id=milestone.id,
                name=milestone.name,
                color=milestone.color,
                activities=roots_in(milestone.id),
            )
            for milestone in milestones
        ],
        unassigned=roots_in(None),
        updated_at=process_map.updated_at,
        lane_order=process_map.lane_order,
        procedure=process_map.procedure,
        hand_drawn=await _is_hand_drawn(db, process_map.id),
        problems=await details_service.problems_by_step(db, process_map.id),
    )


# ------------------------------------------------------------------- saving


class _Outline:
    """One save in progress: what existed, and what the payload kept.

    Deleting is decided by subtraction at the end — anything that existed and
    was not claimed by the payload. Doing it that way rather than by comparing
    lists means a client that forgets to send something loses it, which is the
    contract, and that nothing else can be lost by accident.
    """

    def __init__(self, existing_nodes: list[Node], existing_milestones: list[Milestone]):
        self.nodes = {node.id: node for node in existing_nodes}
        self.milestones = {m.id: m for m in existing_milestones}
        self.kept_nodes: set[uuid.UUID] = set()
        self.kept_milestones: set[uuid.UUID] = set()

    def claim_node(self, node_id: uuid.UUID | None) -> Node | None:
        """The stored node an id refers to, or None if there is not one."""
        node = self.nodes.get(node_id)
        if node is not None:
            self.kept_nodes.add(node_id)
        return node

    def claim_milestone(self, milestone_id: uuid.UUID | None) -> Milestone | None:
        milestone = self.milestones.get(milestone_id)
        if milestone is not None:
            self.kept_milestones.add(milestone_id)
        return milestone


def _every_activity(payload: DiscoverySave) -> list[DiscoveryActivity]:
    """The activities of a save at any depth."""

    def walk(activities: list[DiscoveryActivity]):
        for activity in activities:
            yield activity
            yield from walk(activity.children)

    groups = [*(m.activities for m in payload.milestones), payload.unassigned]
    return [activity for group in groups for activity in walk(group)]


async def _refuse_foreign_ids(
    db: AsyncSession, outline: _Outline, payload: DiscoverySave
) -> None:
    """An id may name something on this map, or something no longer anywhere.

    The second is an undone delete, and it comes back under the id it had — so
    the problems and answers recorded against it are its own again. An id on
    another map is a client bug, and creating a duplicate would hide it.
    """
    activity_ids = {a.id for a in _every_activity(payload) if a.id}
    milestone_ids = {m.id for m in payload.milestones if m.id}
    for model, name, unknown in (
        (Node, "Activity", activity_ids - outline.nodes.keys()),
        (Milestone, "Milestone", milestone_ids - outline.milestones.keys()),
    ):
        if not unknown:
            continue
        foreign = await db.scalar(select(model.id).where(model.id.in_(unknown)).limit(1))
        if foreign is not None:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                f"{name} {foreign} is not on this map",
            )


def _placement(milestone_index: int, row: int, depth: int) -> tuple[float, float]:
    """Somewhere sensible on the diagram for an activity captured as text."""
    return (
        milestone_index * COLUMN_WIDTH + depth * INDENT_WIDTH,
        row * ROW_HEIGHT,
    )


class _Writer:
    """Walks the payload, writing nodes and remembering how far down it is."""

    def __init__(self, db: AsyncSession, map_id: uuid.UUID, outline: _Outline):
        self.db = db
        self.map_id = map_id
        self.outline = outline
        self.row = 0
        self.activity_ids: dict[str, uuid.UUID] = {}
        self.written: list[tuple[Node, DiscoveryActivity]] = []
        # Where activities already sit. A new one is placed by its position in
        # the outline, but existing ones keep the coordinates they were given
        # when *they* were new — so inserting in the middle shifts every row
        # below it and would drop the new activity exactly on top of one that
        # has not moved.
        self.taken = {
            (node.position_x, node.position_y) for node in outline.nodes.values()
        }

    def _free_spot(self, milestone_index: int, depth: int) -> tuple[float, float]:
        x, y = _placement(milestone_index, self.row, depth)
        while (x, y) in self.taken:
            y += ROW_HEIGHT
        self.taken.add((x, y))
        return x, y

    def write_tree(
        self,
        activities: list[DiscoveryActivity],
        milestone_id: uuid.UUID | None,
        milestone_index: int,
        parent_id: uuid.UUID | None = None,
        depth: int = 0,
    ) -> None:
        for order_index, activity in enumerate(activities):
            node = self.outline.claim_node(activity.id)
            if node is None:
                x, y = self._free_spot(milestone_index, depth)
                node = Node(
                    id=activity.id or uuid.uuid4(),
                    map_id=self.map_id,
                    kind=node_kinds.ACTIVITY,
                    subtype=activity.subtype,
                    position_x=x,
                    position_y=y,
                )
                self.db.add(node)

            node.label = activity.label
            node.description = activity.description
            node.participant = activity.participant
            node.subtype = activity.subtype
            node.linked_map_id = activity.linked_map_id
            node.data = activity.data
            # A child belongs to whatever milestone its parent does. Letting
            # the two differ would put a step in one stage and the work it is
            # part of in another, which the outline has no way to show.
            node.milestone_id = milestone_id
            node.parent_node_id = parent_id
            node.order_index = order_index

            self.written.append((node, activity))
            if activity.local_id is not None:
                self.activity_ids[activity.local_id] = node.id

            self.row += 1
            self.write_tree(
                activity.children, milestone_id, milestone_index, node.id, depth + 1
            )


async def _lock_and_check_version(
    db: AsyncSession, map_id: uuid.UUID, expected_version: int
) -> ProcessMap:
    process_map = await db.scalar(
        select(ProcessMap).where(ProcessMap.id == map_id).with_for_update()
    )
    if process_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Process map not found")
    if process_map.version != expected_version:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Stale outline: map is at version {process_map.version}, "
            f"save carried version {expected_version}. Reload and reapply.",
        )
    return process_map


def _dropped_nodes(outline: _Outline) -> list[uuid.UUID]:
    return [nid for nid in outline.nodes if nid not in outline.kept_nodes]


async def _delete_dropped(db: AsyncSession, outline: _Outline) -> None:
    """Remove the activities and milestones the payload left out.

    Edges attached to a deleted activity go with it — an edge with one end
    missing is not a diagram, it is a crash. Improvement areas fall back to map
    level instead, because a flagged problem is worth more than its anchor.
    """
    dropped_nodes = _dropped_nodes(outline)
    if dropped_nodes:
        await db.execute(
            delete(Edge).where(
                Edge.source_node_id.in_(dropped_nodes)
                | Edge.target_node_id.in_(dropped_nodes)
            )
        )
        await db.execute(
            update(ImprovementArea)
            .where(ImprovementArea.node_id.in_(dropped_nodes))
            .values(node_id=None)
        )
        # Children first: the FK cascades, but a cascade would also take
        # children the payload kept, and those have already been re-parented.
        await db.execute(delete(Node).where(Node.id.in_(dropped_nodes)))

    dropped_milestones = [
        mid for mid in outline.milestones if mid not in outline.kept_milestones
    ]
    if dropped_milestones:
        await db.execute(delete(Milestone).where(Milestone.id.in_(dropped_milestones)))
    await db.flush()


_STOPS_THERE = (node_kinds.THEN_TO, node_kinds.THE_END)


def _resolve_branches(writer: _Writer) -> None:
    """Point every "go to" at the id its step ended up with.

    A client names the step by its own handle, since the step may be as new as
    the one that says so. One that names a step no longer here is forgotten.
    """
    on_map = {str(node.id) for node, _ in writer.written}
    for node, _ in writer.written:
        for key in (node_kinds.NO_TO, node_kinds.THEN_TO):
            spoken = node.data.get(key)
            if spoken is None or (key, spoken) == _STOPS_THERE:
                continue
            target = str(writer.activity_ids.get(spoken, spoken))
            rest = {k: v for k, v in node.data.items() if k != key}
            node.data = {**rest, key: target} if target in on_map else rest


async def _write_systems(
    db: AsyncSession, process_map: ProcessMap, writer: _Writer
) -> None:
    """Record the systems of the steps whose systems changed."""
    stored = await _systems(db, process_map, [node.id for node, _ in writer.written])
    for node, activity in writer.written:
        systems = activity.systems
        if systems is None or systems == stored.get(node.id, []):
            continue
        await properties_service.write(
            db, properties.NODE, node.id, {properties.SYSTEMS: systems},
            process_map.organization_id,
        )


async def _write_documents(
    db: AsyncSession, process_map: ProcessMap, writer: _Writer
) -> None:
    """Record the documents of the steps whose documents changed."""
    stored = await step_documents_service.read(
        db, [node.id for node, _ in writer.written]
    )
    for node, activity in writer.written:
        documents = activity.documents
        if documents is None or documents == stored.get(node.id, []):
            continue
        await step_documents_service.write(
            db, process_map.organization_id, node.id, documents
        )


async def save_discovery(
    db: AsyncSession, map_id: uuid.UUID, payload: DiscoverySave
) -> DiscoverySaveResult:
    """Make the outline match the payload, atomically, bumping the version.

    Returns the stored outline in full — it is small, and a client that has
    stopped typing can simply adopt it — together with the ids assigned to
    whatever the payload had only a ``local_id`` for, which is what a client
    that is still typing uses instead.
    """
    process_map = await _lock_and_check_version(db, map_id, payload.version)
    sync = await OutlineSync.start(db, process_map)

    outline = _Outline(
        await _activities(db, map_id), await _milestones(db, map_id)
    )
    await _refuse_foreign_ids(db, outline, payload)
    writer = _Writer(db, map_id, outline)
    milestone_ids: dict[str, uuid.UUID] = {}

    for index, milestone_payload in enumerate(payload.milestones):
        milestone = outline.claim_milestone(milestone_payload.id)
        if milestone is None:
            milestone = Milestone(
                id=milestone_payload.id or uuid.uuid4(),
                map_id=map_id,
                name=milestone_payload.name,
            )
            db.add(milestone)
        milestone.name = milestone_payload.name
        milestone.color = milestone_payload.color
        milestone.order_index = index
        if milestone_payload.local_id is not None:
            milestone_ids[milestone_payload.local_id] = milestone.id

        writer.write_tree(milestone_payload.activities, milestone.id, index)

    writer.write_tree(payload.unassigned, None, len(payload.milestones))
    _resolve_branches(writer)

    await db.flush()
    await _write_systems(db, process_map, writer)
    await _write_documents(db, process_map, writer)
    if sync is not None:
        await sync.close_gaps(_dropped_nodes(outline))
    await _delete_dropped(db, outline)
    if sync is not None:
        await sync.bring_in()

    await glossary_service.capture_participants(
        db, process_map.organization_id, (a.participant for a in _every_activity(payload))
    )

    if payload.lane_order is not None:
        process_map.lane_order = payload.lane_order
    if payload.procedure is not None:
        process_map.procedure = payload.procedure.model_dump(mode="json")
    process_map.version += 1
    await db.flush()
    await db.refresh(process_map)

    stored = await load_discovery(db, process_map)
    return DiscoverySaveResult(
        **stored.model_dump(),
        milestone_ids=milestone_ids,
        activity_ids=writer.activity_ids,
    )
