"""Create Diagram: turning a discovery outline into a BPMN-style diagram.

The signature move — an interview-captured outline becomes a presentable
swimlane diagram in one click. Everything the diagram needs is already implied
by the outline, so generation is a reading of it rather than a new authoring
step:

* **Lanes** come from the distinct participants. An activity with no
  participant lands in "Unassigned", because leaving it off the diagram would
  hide work.
* **Flow** follows the order the outline reads in — milestone by milestone,
  activity by activity, a parent before its children. That is the order someone
  described the process in, which is the best available guess at its sequence.
* **Events** bracket the flow: exactly one start and one end, because a
  generated diagram with two starts is not a diagram anyone can read.
* **Columns** are the milestones, unchanged.

Regeneration is deliberately destructive of the *generated* parts only: it
rewrites the flow it generated and the start/end pair, and leaves the activities
alone. A flow someone has shaped by hand — a decision, a labelled path, a drawn
line — is kept, because the outline has no way to say it again.
Activities carry their descriptions, their participants and anything else the
outline captured, and rebuilding them from scratch would throw that away to
save a join.

**The outline keeps the diagram current, not the other way round.** Steps
added, removed, or given to someone else in the outline are carried across when
it is saved (see ``services/outline_sync.py``). Running Create Diagram again
puts the layout and the reading order back to what the outline says.
"""
import uuid
from datetime import datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Edge, Milestone, Node, ProcessMap, Swimlane, node_kinds
from app.services import flow as flow_service
from app.services import layout as layout_service
from app.services import paths
from app.services.security import now

UNASSIGNED_LANE = "Unassigned"


async def _load(db: AsyncSession, map_id: uuid.UUID):
    milestones = list(
        await db.scalars(
            select(Milestone)
            .where(Milestone.map_id == map_id)
            .order_by(Milestone.order_index, Milestone.created_at, Milestone.id)
        )
    )
    nodes = list(
        await db.scalars(
            select(Node)
            .where(Node.map_id == map_id)
            .order_by(Node.order_index, Node.created_at, Node.id)
        )
    )
    lanes = list(
        await db.scalars(
            select(Swimlane)
            .where(Swimlane.map_id == map_id)
            .order_by(Swimlane.order_index, Swimlane.created_at, Swimlane.id)
        )
    )
    return milestones, nodes, lanes


def flow_order(activities: list[Node], milestones: list[Milestone]) -> list[Node]:
    """The order the outline reads in: milestone by milestone, parents first.

    A child is a step of its parent, so it comes directly after it — the same
    sequence the outline panel shows top to bottom.
    """
    by_parent: dict = {}
    for node in activities:
        by_parent.setdefault(node.parent_node_id, []).append(node)
    for group in by_parent.values():
        group.sort(key=lambda n: (n.order_index, n.created_at, n.id))

    def walk(parent_id) -> list[Node]:
        result = []
        for node in by_parent.get(parent_id, []):
            result.append(node)
            result.extend(walk(node.id))
        return result

    milestone_rank = {m.id: index for index, m in enumerate(milestones)}
    roots = by_parent.get(None, [])
    # Activities in no milestone come last, the same place the outline shows
    # them, rather than being interleaved by whatever their order_index says.
    roots.sort(
        key=lambda n: (
            milestone_rank.get(n.milestone_id, len(milestone_rank)),
            n.order_index,
            n.created_at,
            n.id,
        )
    )

    ordered: list[Node] = []
    for root in roots:
        ordered.append(root)
        ordered.extend(walk(root.id))
    return ordered


def participant_of(node: Node) -> str:
    return (node.participant or "").strip() or UNASSIGNED_LANE


def _in_lane_order(names: list[str], lane_order: list[str]) -> list[str]:
    """Lanes as they were dragged on the process map, then the rest as they come."""
    place = {name or UNASSIGNED_LANE: at for at, name in enumerate(lane_order)}
    return sorted(names, key=lambda name: place.get(name, len(place)))


async def _ensure_lanes(
    db: AsyncSession,
    process_map: ProcessMap,
    activities: list[Node],
    existing: list[Swimlane],
) -> dict[str, Swimlane]:
    """One lane per distinct participant, in the process map's order.

    Existing lanes are reused by name so that regenerating does not orphan the
    activities already assigned to them, or renumber lanes the user has
    reordered by hand.
    """
    by_name = {lane.name: lane for lane in existing}

    wanted: list[str] = []
    for node in activities:
        name = participant_of(node)
        if name not in wanted:
            wanted.append(name)

    lanes: dict[str, Swimlane] = {}
    for index, name in enumerate(_in_lane_order(wanted, process_map.lane_order)):
        lane = by_name.get(name)
        if lane is None:
            lane = Swimlane(
                id=uuid.uuid4(), map_id=process_map.id, name=name, order_index=index
            )
            db.add(lane)
        else:
            lane.order_index = index
        lanes[name] = lane

    # Lanes for participants nobody uses any more are dropped, but only if
    # nothing is left in them — a lane the user made by hand and filled is not
    # generation's to remove.
    for name, lane in by_name.items():
        if name not in lanes and not any(n.swimlane_id == lane.id for n in activities):
            await db.delete(lane)

    await db.flush()
    return lanes


async def _ensure_events(
    db: AsyncSession, map_id: uuid.UUID, nodes: list[Node]
) -> tuple[Node, Node]:
    """Exactly one start and one end, reusing them if they already exist.

    Reused rather than recreated so that a pinned or renamed event survives a
    regeneration; extras are removed because a generated diagram with two
    starts is not one anyone can read.
    """
    events = [n for n in nodes if n.kind == node_kinds.EVENT]

    def take(subtype: str, label: str) -> Node:
        matching = [n for n in events if n.subtype == subtype]
        if matching:
            for extra in matching[1:]:
                db.delete(extra)
            return matching[0]
        node = Node(
            id=uuid.uuid4(),
            map_id=map_id,
            kind=node_kinds.EVENT,
            subtype=subtype,
            label=label,
            position_x=0,
            position_y=0,
        )
        db.add(node)
        return node

    start = take(node_kinds.START_NORMAL, "Start")
    end = take(node_kinds.END_NORMAL, "End")
    await db.flush()
    return start, end


async def _rebuild_flow(
    db: AsyncSession, map_id: uuid.UUID, chains: list[list[Node]]
) -> None:
    """Replace the flow edges with one chain through each sequence given.

    Several chains rather than one, because nesting is a level and not a
    detour: the steps inside a subprocess run in their own sequence, and the
    level above runs straight past it. Chaining them into the main flow would
    mean collapsing a subprocess broke the line through the diagram.

    Only for a flow the outline can describe in full; see ``_ensure_flow``.
    """
    await db.execute(delete(Edge).where(Edge.map_id == map_id))
    await db.flush()

    for sequence in chains:
        for source, target in zip(sequence, sequence[1:]):
            db.add(
                Edge(
                    id=uuid.uuid4(),
                    map_id=map_id,
                    source_node_id=source.id,
                    target_node_id=target.id,
                    edge_type="flow",
                )
            )
    await db.flush()


async def _ensure_flow(
    db: AsyncSession,
    map_id: uuid.UUID,
    nodes: list[Node],
    ordered: list[Node],
    start: Node,
    end: Node,
) -> None:
    """Rebuild a flow the outline describes, or keep one shaped by hand.

    The outline is a list, so it cannot hold a decision. Rebuilding a branched
    flow from it would delete every line of the branch; such a flow is kept,
    and only steps with no line at all are brought into it.
    """
    # The main flow runs through the top level's happy path only; nested steps run in their
    # own chain inside the subprocess they belong to.
    top_level = paths.main_flow(ordered)
    nested = nested_chains(ordered)

    flow = await flow_service.Flow.load(db, map_id)
    if not flow_service.is_hand_made(nodes, flow.edges):
        await _rebuild_flow(db, map_id, [[start, *top_level, end], *nested])
        return

    flow_service.join_new_steps(
        flow, [top_level, *nested], start, {n.id for n in ordered}
    )
    await db.flush()


def nested_chains(activities: list[Node]) -> list[list[Node]]:
    """One chain per parent, through the steps nested under it.

    Outline nesting *is* subprocess structure: pressing Tab on a step says it
    happens inside the one above, which is what a subprocess means.
    """
    by_parent: dict = {}
    for node in activities:
        if node.parent_node_id is not None:
            by_parent.setdefault(node.parent_node_id, []).append(node)

    chains = []
    for children in by_parent.values():
        children.sort(key=lambda n: (n.order_index, n.created_at, n.id))
        if len(children) > 1:
            chains.append(children)
    return chains


def promote_parents(activities: list[Node]) -> None:
    """An activity with steps inside it is a subprocess, and is drawn as one.

    Only a plain task is promoted. Someone who said a step is a User task and
    then broke it into sub-steps meant both things, and overwriting the choice
    they made by hand would be the generator having an opinion about it.
    """
    parents = {n.parent_node_id for n in activities if n.parent_node_id is not None}
    for node in activities:
        if node.id in parents and node.subtype == node_kinds.NORMAL:
            node.subtype = node_kinds.SUBPROCESS


async def generate_diagram(db: AsyncSession, process_map: ProcessMap) -> datetime:
    """Build the diagram from the outline. Returns when it was generated.

    Idempotent in the sense that matters: running it twice on an unchanged
    outline gives the same diagram, with the same activity ids.
    """
    await _draw(db, process_map)
    process_map.version += 1
    await db.flush()
    return process_map.diagram_generated_at


async def ensure_diagram(db: AsyncSession, process_map: ProcessMap) -> None:
    """Draw the diagram for something that needs one, if nobody has yet.

    The workspace draws its maps from the outline, so a process can be finished
    without its diagram ever having been opened. The version stays put: nothing
    an open editor is holding has changed.
    """
    if process_map.diagram_generated_at is not None:
        return
    _, nodes, _ = await _load(db, process_map.id)
    edges = await db.scalar(select(Edge.id).where(Edge.map_id == process_map.id).limit(1))
    if edges is None and any(n.kind == node_kinds.ACTIVITY for n in nodes):
        await _draw(db, process_map)


async def _draw(db: AsyncSession, process_map: ProcessMap) -> None:
    milestones, nodes, lanes = await _load(db, process_map.id)
    activities = [n for n in nodes if n.kind == node_kinds.ACTIVITY]

    ordered = flow_order(activities, milestones)
    lane_by_name = await _ensure_lanes(db, process_map, ordered, lanes)
    for node in ordered:
        node.swimlane_id = lane_by_name[participant_of(node)].id

    promote_parents(ordered)
    start, end = await _ensure_events(db, process_map.id, nodes)
    await _ensure_flow(db, process_map.id, nodes, ordered, start, end)
    await flow_service.draw_branches(db, process_map.id, ordered, start, end)

    _, all_nodes, all_lanes = await _load(db, process_map.id)
    layout_service.apply_layout(all_nodes, milestones, all_lanes)

    process_map.diagram_generated_at = now()
    await db.flush()


async def reset_layout(db: AsyncSession, process_map: ProcessMap) -> int:
    """Put everything back where the algorithm says, except what is pinned."""
    milestones, nodes, lanes = await _load(db, process_map.id)
    moved = layout_service.apply_layout(nodes, milestones, lanes)

    process_map.version += 1
    await db.flush()
    return moved
