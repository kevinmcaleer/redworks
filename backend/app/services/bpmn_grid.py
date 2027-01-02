"""Where the steps go in an exported BPMN file.

The detailed diagram stacks the steps of a phase on top of each other, which
leaves no room for the diamonds and circles BPMN puts around them. So a map
nobody has arranged by hand is exported the way the process map draws it: a
column for each step in turn, a lane for each role, and what goes wrong on a
row below. Where each step really is travels in the file for reading it back.
"""
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field

from app.models import Edge, Milestone, Node, Swimlane, node_kinds
from app.services import flow, layout, paths
from app.services.bpmn_boxes import (
    CLEAR,
    EVENT_SIZE,
    SLOT,
    Box,
    box_of,
    is_optional,
    size_in_bpmn,
)

ROW = 120
LANE_PADDING = 50
#: Between two columns, for lines to turn in.
GUTTER = 56
#: Under a lane's last row, for lines that go round.
FOOT = 30


@dataclass(frozen=True)
class Band:
    top: float
    height: float
    #: What the documents along its first row take, and from row to row.
    head: float = 0
    row: float = ROW

    @property
    def bottom(self) -> float:
        return self.top + self.height


@dataclass
class Placing:
    boxes: dict[uuid.UUID, Box] = field(default_factory=dict)
    bands: dict[uuid.UUID, Band] = field(default_factory=dict)
    #: The line along which each lane's exceptions run.
    exception_line: dict[uuid.UUID, float] = field(default_factory=dict)


def is_arranged(
    nodes: list[Node], edges: list[Edge], lanes: list[Swimlane]
) -> bool:
    """Whether somebody has made the detailed diagram their own."""
    known = {lane.id for lane in lanes}
    return flow.is_hand_made(nodes, edges) or any(
        node.pinned
        or (
            node.swimlane_id not in known
            if node.kind == node_kinds.ACTIVITY
            else node.subtype not in (node_kinds.START_NORMAL, node_kinds.END_NORMAL)
        )
        for node in nodes
    )


def as_stored(
    nodes: list[Node], milestones: list[Milestone], lanes: list[Swimlane]
) -> Placing:
    """Everything where somebody put it."""
    height = layout.lane_height_for(nodes, milestones, lanes)
    return Placing(
        {node.id: box_of(node) for node in nodes},
        {lane.id: Band(at * height, height) for at, lane in enumerate(lanes)},
    )


def in_columns(
    nodes: list[Node],
    lanes: list[Swimlane],
    ordered: Sequence[Node],
    found: list[paths.ExceptionPath],
    rooms: Mapping[uuid.UUID, float] = {},
) -> Placing:
    """One column a step, in the order they happen.

    ``rooms`` is the height each step needs above it for its documents.
    """
    top_level = [step for step in ordered if step.parent_node_id is None]
    alongside = {s.id: run[0] for run in paths.side_by_side(ordered) for s in run}
    rows, aside, deepest = _rows(top_level, alongside)
    placing = Placing(bands=_bands(lanes, deepest, _room_by_row(top_level, rows, rooms)))
    for lane_id, band in placing.bands.items():
        if lane_id in aside:
            placing.exception_line[lane_id] = _line(band, aside[lane_id])

    ends_alone = {path.steps[-1].id for path in found if path.carries_on}
    waited_on = {path.host.id for path in found if path.host}
    x = float(GUTTER * 2 + EVENT_SIZE)
    column: dict[uuid.UUID, float] = {}
    for step in top_level:
        first = alongside.get(step.id, step)
        if first.id not in column:
            run = [s for s in top_level if alongside.get(s.id, s) is first]
            x += SLOT * max(slots_before(s, waited_on) for s in run)
            # Together, they part and meet, and may come by more than one way.
            x += 2 * SLOT if len(run) > 1 else 0
            column[first.id] = x
            x += layout.NODE_WIDTH + GUTTER
            if len(run) > 1:
                x += 2 * SLOT
            elif step.id in ends_alone:
                x += SLOT + CLEAR
        placing.boxes[step.id] = _in_cell(
            step, column[first.id], _line(placing.bands[step.swimlane_id], rows[step.id])
        )
    _place_ends(placing, nodes, top_level, x)
    return placing


def slots_before(step: Node, waited_on: set[uuid.UUID]) -> int:
    """How many diamonds stand just ahead of a step on its own account."""
    either = step.subtype == node_kinds.WAIT and step.id in waited_on
    return is_optional(step) + either


def _rows(
    top_level: list[Node], alongside: dict[uuid.UUID, Node]
) -> tuple[dict[uuid.UUID, int], dict[uuid.UUID, int], dict[uuid.UUID, int]]:
    """Each step's row in its lane, each lane's row for exceptions, and its last.

    Steps at the same time in one lane are under each other. A wait keeps the
    exception row too, for what it might hear of instead.
    """
    rows: dict[uuid.UUID, int] = {}
    shared: dict[tuple, int] = {}
    deepest: dict[uuid.UUID, int] = {}
    for step in top_level:
        if paths.is_exception(step):
            continue
        cell = (alongside.get(step.id, step).id, step.swimlane_id)
        rows[step.id] = shared.get(cell, 0)
        shared[cell] = rows[step.id] + 1
        deepest[step.swimlane_id] = max(
            deepest.get(step.swimlane_id, 0), rows[step.id]
        )
    aside: dict[uuid.UUID, int] = {}
    host = None
    for step in top_level:
        if not paths.is_exception(step):
            host = step
            continue
        for each in (step, host):
            if each is step or (host and host.subtype == node_kinds.WAIT):
                lane = each.swimlane_id
                aside[lane] = deepest[lane] + 1 if lane in deepest else 0
        rows[step.id] = aside[step.swimlane_id]
    return rows, aside, {**deepest, **aside}


def _room_by_row(
    steps: list[Node],
    rows: dict[uuid.UUID, int],
    rooms: Mapping[uuid.UUID, float],
) -> dict[tuple[uuid.UUID, bool], float]:
    """The most any step needs on each lane's first row, and on those below."""
    found: dict[tuple[uuid.UUID, bool], float] = {}
    for step in steps:
        row = (step.swimlane_id, rows[step.id] == 0)
        found[row] = max(found.get(row, 0), rooms.get(step.id, 0))
    return found


def _bands(
    lanes: list[Swimlane],
    deepest: dict[uuid.UUID, int],
    room: dict[tuple[uuid.UUID, bool], float],
) -> dict[uuid.UUID, Band]:
    bands, top = {}, 0.0
    for lane in lanes:
        head, row = room.get((lane.id, True), 0), ROW + room.get((lane.id, False), 0)
        height = (
            2 * LANE_PADDING
            + layout.NODE_HEIGHT
            + head
            + deepest.get(lane.id, 0) * row
            + FOOT
        )
        bands[lane.id] = Band(top, height, head, row)
        top += height
    return bands


def _line(band: Band, row: int) -> float:
    first = band.top + band.head + LANE_PADDING + layout.NODE_HEIGHT / 2
    return first + row * band.row


def _in_cell(step: Node, x: float, line: float) -> Box:
    size = size_in_bpmn(step)
    width, height = (size, size) if size else (layout.NODE_WIDTH, layout.NODE_HEIGHT)
    return Box(x + (layout.NODE_WIDTH - width) / 2, line - height / 2, width, height)


def _place_ends(
    placing: Placing, nodes: list[Node], top_level: list[Node], right: float
) -> None:
    """The start and end circles, level with the steps they lead to and from."""
    main = [s for s in top_level if not paths.is_exception(s)] or top_level
    for node in nodes:
        if node.kind != node_kinds.EVENT:
            continue
        first = node_kinds.is_start(node.kind, node.subtype)
        beside = placing.boxes[(main[0] if first else main[-1]).id]
        x = float(GUTTER) if first else right + CLEAR
        placing.boxes[node.id] = Box(
            x, beside.middle[1] - EVENT_SIZE / 2, EVENT_SIZE, EVENT_SIZE
        )


def inside(steps: Sequence[Node]) -> dict[uuid.UUID, Box]:
    """The steps of one subprocess, along a row on a page of their own."""
    return {
        step.id: _in_cell(
            step, GUTTER + at * (layout.NODE_WIDTH + GUTTER), LANE_PADDING + 30
        )
        for at, step in enumerate(steps)
    }
