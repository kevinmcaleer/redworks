"""Constrained auto-layout for the process diagram.

The point of a generated diagram is that it never turns into spaghetti, and the
way to guarantee that is to compute positions rather than remember where things
were dropped. So this is a pure function over the graph's structure: same
structure in, same coordinates out, every time.

The grid is milestone columns across and swimlane rows down. An activity's
column comes from its milestone and its row from its participant's lane, which
means a diagram's shape is a direct reading of the two questions the discovery
map already asked — when does this happen, and who does it.

Two things break the purity deliberately:

* **Pinned nodes** keep the coordinates they were pinned at. A layout that
  moved them would make pinning meaningless.
* **Start and end events** sit in a column of their own at either end, outside
  the milestone grid, because they belong to the process rather than to any
  stage of it.

Only one implementation, on the server. Unlike Mermaid — which the editor
renders live as you type — nothing needs a layout before a save, so there is no
reason to maintain a mirrored copy that could drift.
"""
from dataclasses import dataclass

from app.models import Milestone, Node, Swimlane, node_kinds

# Grid geometry. Generous enough that a label of a few words does not collide
# with the next column, and a lane holds two stacked activities without
# touching the band's edge.
COLUMN_WIDTH = 260
LANE_HEIGHT = 180
NODE_WIDTH = 160
NODE_HEIGHT = 60
# Stacked activities share a column and a lane, which is the only manual
# arrangement the editor allows.
STACK_SPACING = 80
EVENT_SIZE = 40


@dataclass(frozen=True)
class Placement:
    """Where one node goes, and how big it is."""

    node_id: object
    x: float
    y: float
    width: float
    height: float


def _column_x(index: int) -> float:
    """Left edge of the content area of a milestone column."""
    return index * COLUMN_WIDTH + (COLUMN_WIDTH - NODE_WIDTH) / 2


def _lane_y(index: int, lane_height: float = LANE_HEIGHT) -> float:
    """Top of the first node in a lane band."""
    return index * lane_height + (LANE_HEIGHT - NODE_HEIGHT) / 2


def _order_of(items: list, key=lambda item: item.id) -> dict:
    return {key(item): index for index, item in enumerate(items)}


def _cell_counts(nodes: list[Node], milestone_order: dict, lane_order: dict) -> dict:
    counts: dict[tuple, int] = {}
    for node in nodes:
        if node.kind != node_kinds.ACTIVITY or node.pinned:
            continue
        cell = (
            milestone_order.get(node.milestone_id, len(milestone_order)),
            lane_order.get(node.swimlane_id, 0),
        )
        counts[cell] = counts.get(cell, 0) + 1
    return counts


def lane_height_for(
    nodes: list[Node], milestones: list[Milestone], lanes: list[Swimlane]
) -> float:
    """How tall a lane band has to be to hold its fullest cell.

    Uniform across all lanes rather than per-lane. Variable heights would read
    slightly better, but they turn "which lane is this y in" from arithmetic
    into a lookup that the editor would have to be handed separately — and the
    editor has to answer that question on every frame of a drag.
    """
    counts = _cell_counts(
        nodes, _order_of(_sorted_milestones(milestones)), _order_of(_sorted_lanes(lanes))
    )
    deepest = max(counts.values(), default=1)
    margin = (LANE_HEIGHT - NODE_HEIGHT) / 2
    needed = 2 * margin + NODE_HEIGHT + (deepest - 1) * STACK_SPACING
    return max(LANE_HEIGHT, needed)


def lane_row_y(lanes: list[Swimlane], lane_id: object, lane_height: float) -> float:
    """The y of the first row of the given lane, in display order.

    For placing a single node into a lane without relaying the whole map: the
    participant coupling moves a node's row while leaving its column — when
    it happens — alone.
    """
    ordered = _sorted_lanes(lanes)
    index = next((i for i, lane in enumerate(ordered) if lane.id == lane_id), 0)
    return _lane_y(index, lane_height)


def column_x_for(node: Node, milestones: list[Milestone]) -> float:
    """The x of a step's milestone column, after the leading event column."""
    order = _order_of(_sorted_milestones(milestones))
    return _column_x(1 + order.get(node.milestone_id, len(order)))


def _rows_in(lane_height: float) -> int:
    """How many stacked activities a band of this height holds."""
    return int((lane_height - LANE_HEIGHT) // STACK_SPACING) + 1


def _overlaps(x: float, y: float, other: Node) -> bool:
    width = other.width if other.width is not None else NODE_WIDTH
    height = other.height if other.height is not None else NODE_HEIGHT
    return (
        x < other.position_x + width
        and other.position_x < x + NODE_WIDTH
        and y < other.position_y + height
        and other.position_y < y + NODE_HEIGHT
    )


def free_row_y(
    node: Node, others: list[Node], lanes: list[Swimlane], lane_height: float
) -> float:
    """The first row of the node's lane where it would cover nothing.

    A crowded lane can be full of things the band does not grow for, such as a
    gateway. Covering one of those is then preferred to covering a step.
    """
    first = lane_row_y(lanes, node.swimlane_id, lane_height)
    rows = [first + row * STACK_SPACING for row in range(_rows_in(lane_height))]
    in_the_way = [n for n in others if n.attached_to_node_id != node.id]
    steps = [n for n in in_the_way if n.kind == node_kinds.ACTIVITY]

    for obstacles in (in_the_way, steps):
        for y in rows:
            if not any(_overlaps(node.position_x, y, other) for other in obstacles):
                return y
    return first


def overflows_lane(node: Node, lanes: list[Swimlane], lane_height: float) -> bool:
    """Whether a step sits below the last row its own lane now has."""
    if node.kind != node_kinds.ACTIVITY or node.pinned or node.swimlane_id is None:
        return False
    first = lane_row_y(lanes, node.swimlane_id, lane_height)
    return node.position_y > first + (_rows_in(lane_height) - 1) * STACK_SPACING


def resize_lanes(nodes: list[Node], before: float, after: float) -> None:
    """Keep everything in its band when all the bands change height."""
    if before == after:
        return
    for node in nodes:
        if not node.pinned:
            node.position_y += (node.position_y // before) * (after - before)


def _sorted_milestones(milestones: list[Milestone]) -> list[Milestone]:
    return sorted(milestones, key=lambda m: (m.order_index, m.created_at, m.id))


def _sorted_lanes(lanes: list[Swimlane]) -> list[Swimlane]:
    return sorted(lanes, key=lambda lane: (lane.order_index, lane.created_at, lane.id))


def compute_layout(
    nodes: list[Node],
    milestones: list[Milestone],
    lanes: list[Swimlane],
    lane_height: float | None = None,
) -> list[Placement]:
    """Place every node on the grid, leaving pinned ones where they are.

    Activities are placed by milestone column and lane row. Where several share
    a cell — the same stage done by the same participant — they stack downwards
    in outline order, which is the reading order the discovery map established.

    Events go in the leading and trailing columns, vertically centred over the
    whole lane stack, because a start that sat in one participant's lane would
    be claiming that participant starts the process.
    """
    milestone_order = _order_of(_sorted_milestones(milestones))
    lane_order = _order_of(_sorted_lanes(lanes))
    lane_count = max(len(lanes), 1)
    # Bands grow to fit their fullest cell. Without this a third activity in
    # one stage-and-participant cell spills into the lane below, which reads
    # as somebody else's work.
    height = lane_height if lane_height is not None else lane_height_for(nodes, milestones, lanes)

    placements: list[Placement] = []
    # How many nodes are already in each (column, lane) cell.
    stacked: dict[tuple[int, int], int] = {}

    activities = [n for n in nodes if n.kind == node_kinds.ACTIVITY]
    events = [n for n in nodes if n.kind == node_kinds.EVENT]
    others = [n for n in nodes if n.kind not in (node_kinds.ACTIVITY, node_kinds.EVENT)]

    # Events bracket the process, so the activity columns start one in.
    first_column = 1
    last_column = first_column + max(len(milestones), 1)

    for node in sorted(activities, key=lambda n: (n.order_index, n.created_at, n.id)):
        if node.pinned:
            placements.append(_keep(node))
            continue

        column = first_column + milestone_order.get(node.milestone_id, len(milestone_order))
        lane = lane_order.get(node.swimlane_id, 0)
        depth = stacked.get((column, lane), 0)
        stacked[(column, lane)] = depth + 1

        placements.append(
            Placement(
                node_id=node.id,
                x=_column_x(column),
                y=_lane_y(lane, height) + depth * STACK_SPACING,
                width=NODE_WIDTH,
                height=NODE_HEIGHT,
            )
        )

    middle = (lane_count * height - EVENT_SIZE) / 2
    for node in events:
        if node.pinned:
            placements.append(_keep(node))
            continue

        column = first_column - 1 if node.subtype == node_kinds.START_NORMAL else last_column
        placements.append(
            Placement(
                node_id=node.id,
                x=column * COLUMN_WIDTH + (COLUMN_WIDTH - EVENT_SIZE) / 2,
                y=middle,
                width=EVENT_SIZE,
                height=EVENT_SIZE,
            )
        )

    # Gateways arrive with Roadmap 07 and have no place on the grid yet.
    # Leaving them exactly where they are beats inventing a rule now and having
    # to change it once they are real.
    placements.extend(_keep(node) for node in others)

    return placements


def _keep(node: Node) -> Placement:
    return Placement(
        node_id=node.id,
        x=node.position_x,
        y=node.position_y,
        width=node.width if node.width is not None else NODE_WIDTH,
        height=node.height if node.height is not None else NODE_HEIGHT,
    )


def apply_layout(
    nodes: list[Node],
    milestones: list[Milestone],
    lanes: list[Swimlane],
) -> int:
    """Write computed positions onto the nodes. Returns how many moved."""
    by_id = {node.id: node for node in nodes}
    moved = 0

    for placement in compute_layout(nodes, milestones, lanes):
        node = by_id[placement.node_id]
        if (node.position_x, node.position_y) != (placement.x, placement.y):
            moved += 1
        node.position_x = placement.x
        node.position_y = placement.y
        node.width = placement.width
        node.height = placement.height

    return moved


def lane_span(
    lane_count: int, milestone_count: int, lane_height: float = LANE_HEIGHT
) -> tuple[float, float]:
    """How wide and tall the grid is, for the containers that draw it."""
    columns = milestone_count + 2  # a leading and a trailing event column
    return columns * COLUMN_WIDTH, max(lane_count, 1) * lane_height
