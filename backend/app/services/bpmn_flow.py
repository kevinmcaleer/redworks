"""The shapes BPMN needs that nobody using Redworks has to draw.

A step says "only sometimes needed" or "at the same time as the one above". In
BPMN those are diamonds around the step, with lines of their own. This works
them out from what the steps say, so an exported file means what the process
map shows, and nothing extra is stored.

Every shape made here is marked as such in the file, and every stored line it
replaces is kept beside it, so reading the file back gives the map that was
exported. See ``design/bpmn-extension.md``.
"""
import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field

from app.models import Edge, Node, node_kinds
from app.services import paths
from app.services.bpmn_boxes import (
    CLEAR,
    EVENT_SIZE,
    GATEWAY_SIZE,
    SLOT,
    Box,
    asks,
    element_id,
    is_optional,
)
from app.services.bpmn_grid import Placing, slots_before
from app.services.flow import BRANCH

#: What BPMN calls each thing that can set off an exception path.
_DEFINITION = {
    node_kinds.FAILS: "error",
    node_kinds.LATE: "timer",
    node_kinds.TOLD: "message",
}
_UNSAID = {
    node_kinds.FAILS: "If it fails",
    node_kinds.LATE: "If it takes too long",
    node_kinds.TOLD: "If a message arrives",
}


@dataclass
class Shape:
    """Something BPMN draws that Redworks does not store."""

    id: str
    tag: str
    box: Box
    #: Whose lane it stands in.
    beside: Node
    name: str | None = None
    #: ``timer``, ``message`` or ``error``, on an event.
    definition: str | None = None
    attached_to: Node | None = None
    interrupting: bool = True


@dataclass
class Line:
    id: str
    source: str
    target: str
    label: str | None = None
    edge: Edge | None = None
    #: The label was worked out here, and is not what is stored.
    answer: bool = False
    #: Of steps that happen together, the one this line finishes.
    finishes: Node | None = None


@dataclass
class Flow:
    lines: list[Line]
    shapes: list[Shape] = field(default_factory=list)
    #: Stored lines that are drawn some other way.
    replaced: list[Edge] = field(default_factory=list)


def trigger_of(path: paths.ExceptionPath) -> str:
    said = (path.steps[0].data or {}).get(node_kinds.TRIGGER)
    trigger = said if said in node_kinds.TRIGGERS else node_kinds.FAILS
    # Waiting is not work, so it cannot fail; it can only go on too long.
    if trigger == node_kinds.FAILS and path.host.subtype == node_kinds.WAIT:
        return node_kinds.LATE
    return trigger


def _name_of_trigger(path: paths.ExceptionPath) -> str:
    trigger = trigger_of(path)
    detail = ((path.steps[0].data or {}).get(node_kinds.TRIGGER_DETAIL) or "").strip()
    if not detail:
        return _UNSAID[trigger]
    return f"After {detail}" if trigger == node_kinds.LATE else detail


def question_of(step: Node) -> str:
    """An optional step's condition, asked as the question its diamond puts."""
    needed = ((step.data or {}).get(node_kinds.NEEDED_WHEN) or "").strip()
    return f"{needed.rstrip('?')}?" if needed else "Needed?"


class _Builder:
    def __init__(self, edges: Iterable[Edge], placing: Placing):
        self.placing = placing
        self.flow = Flow(
            [
                Line(
                    element_id(edge.id),
                    element_id(edge.source_node_id),
                    element_id(edge.target_node_id),
                    edge.label,
                    edge,
                )
                for edge in edges
            ]
        )
        #: How far left of each step the shapes before it already reach.
        self.reach: dict[uuid.UUID, float] = {}

    def line(
        self,
        source: str,
        target: str,
        label: str | None = None,
        finishes: Node | None = None,
    ) -> None:
        line_id = f"flow_{source}_{target}"
        self.flow.lines.append(Line(line_id, source, target, label, finishes=finishes))

    def add(self, kind: str, tag: str, box: Box, beside: Node, **more) -> str:
        shape_id = f"{kind}_{beside.id.hex}"
        self.flow.shapes.append(Shape(shape_id, tag, box, beside, **more))
        return shape_id

    def before(self, step: Node, kind: str, tag: str, name: str | None = None) -> str:
        """A diamond just ahead of a step, or of the last one put there."""
        box = self.placing.boxes[step.id]
        x = self.reach.get(step.id, box.x) - CLEAR - GATEWAY_SIZE
        self.reach[step.id] = x
        y = box.middle[1] - GATEWAY_SIZE / 2
        return self.add(
            kind, tag, Box(x, y, GATEWAY_SIZE, GATEWAY_SIZE), step, name=name
        )

    def leaving(self, source: str, *, main_only: bool = False) -> list[Line]:
        return [
            line
            for line in self.flow.lines
            if line.source == source
            and not (main_only and line.edge and line.edge.edge_type == BRANCH)
        ]

    def entering(self, target: str) -> list[Line]:
        return [line for line in self.flow.lines if line.target == target]

    def _replaced(self, line: Line) -> None:
        if line.edge is not None and line.edge not in self.flow.replaced:
            self.flow.replaced.append(line.edge)

    def drop(self, line: Line) -> None:
        self._replaced(line)
        self.flow.lines.remove(line)

    def reroute(
        self, line: Line, *, source: str | None = None, target: str | None = None
    ) -> None:
        self._replaced(line)
        line.source = source or line.source
        line.target = target or line.target


def expand(
    edges: Iterable[Edge],
    ordered: Iterable[Node],
    found: list[paths.ExceptionPath],
    placing: Placing,
) -> Flow:
    """Every line of the diagram, with the shapes its steps imply."""
    steps = list(ordered)
    build = _Builder(edges, placing)
    waited_on = {path.host.id for path in found if path.host}
    joins = _run_together(build, steps, waited_on)
    _leave_by_the_edge(build, found, joins, {str(step.id): step for step in steps})
    for step in steps:
        if is_optional(step):
            _make_optional(build, step)
    _wait_once_for_each(build)
    _answer_both_ways(build, steps)
    return build.flow


def _run_together(
    build: _Builder, steps: list[Node], waited_on: set[uuid.UUID]
) -> dict[uuid.UUID, str]:
    """Two diamonds around steps that happen at once. Returns each one's second.

    Only where the steps follow each other: somebody who has drawn the lines
    differently on the detailed diagram meant what they drew.
    """
    joins: dict[uuid.UUID, str] = {}
    for run in paths.side_by_side(steps):
        ids = [element_id(step.id) for step in run]
        between = [
            [line for line in build.leaving(a, main_only=True)] for a in ids[:-1]
        ]
        if any(
            len(lines) != 1 or lines[0].target != b
            for lines, b in zip(between, ids[1:])
        ):
            continue
        onward = build.leaving(ids[-1], main_only=True)
        for lines in between:
            build.drop(lines[0])

        boxes = [build.placing.boxes[step.id] for step in run]
        middle = boxes[0].middle[1] - GATEWAY_SIZE / 2
        ahead = max(slots_before(step, waited_on) for step in run) + 1
        x = min(box.x for box in boxes) - ahead * SLOT
        split = build.add("split", "parallelGateway", _diamond(x, middle), run[0])
        join = build.add(
            "join",
            "parallelGateway",
            _diamond(max(box.right for box in boxes) + CLEAR, middle),
            run[0],
        )
        for line in build.entering(ids[0]):
            build.reroute(line, target=split)
        for line in onward:
            build.reroute(line, source=join)
        for step, step_id in zip(run, ids):
            build.line(split, step_id)
            build.line(step_id, join, finishes=step)
            joins[step.id] = join
    return joins


def _leave_by_the_edge(
    build: _Builder,
    found: list[paths.ExceptionPath],
    joins: dict[uuid.UUID, str],
    by_id: dict[str, Node],
) -> None:
    """An exception leaves a step through an event on its edge.

    A second line straight out of a step would mean both happen every time.
    """
    used: dict[uuid.UUID, int] = {}
    for path in found:
        host, last = path.host, path.steps[-1]
        if host is None or host.kind != node_kinds.ACTIVITY or asks(host):
            continue
        first = element_id(path.steps[0].id)
        way_out = next(
            (line for line in build.leaving(element_id(host.id)) if line.target == first),
            None,
        )
        # A "no" from somewhere else is the way in, so nothing leaves the host.
        if way_out is not None:
            place = used.get(host.id, 0)
            used[host.id] = place + 1
            event = _event_for(build, path, place)
            build.reroute(way_out, source=event)
            way_out.label = None

        last_id = element_id(last.id)
        if path.carries_on:
            box = build.placing.boxes[last.id]
            finish = build.add(
                "done",
                "endEvent",
                Box(
                    box.right + 2 * CLEAR,
                    box.middle[1] - EVENT_SIZE / 2,
                    EVENT_SIZE,
                    EVENT_SIZE,
                ),
                last,
                name="End",
            )
            build.line(last_id, finish, "Yes" if asks(last) else None)
        elif host.id in joins and not path.says_where_next(by_id) and path.rejoins:
            for line in build.leaving(last_id):
                if line.target == element_id(path.rejoins.id):
                    build.reroute(line, target=joins[host.id])
                    line.finishes = host


def _event_for(build: _Builder, path: paths.ExceptionPath, place: int) -> str:
    host, first = path.host, path.steps[0]
    definition = _DEFINITION[trigger_of(path)]
    name = _name_of_trigger(path)
    box = build.placing.boxes[host.id]
    if host.subtype == node_kinds.WAIT:
        return _instead_of_waiting(build, path, place, definition, name)
    return build.add(
        "edge",
        "boundaryEvent",
        Box(
            box.right - (place + 1) * (EVENT_SIZE + CLEAR),
            box.bottom - EVENT_SIZE / 2,
            EVENT_SIZE,
            EVENT_SIZE,
        ),
        first,
        name=name,
        definition=definition,
        attached_to=host,
        interrupting=not path.carries_on,
    )


def _instead_of_waiting(
    build: _Builder, path: paths.ExceptionPath, place: int, definition: str, name: str
) -> str:
    """Nothing can sit on the edge of a wait, which is an event itself.

    BPMN's way is a diamond before it that takes whichever event comes first.
    """
    host_id, gateway = element_id(path.host.id), f"either_{path.host.id.hex}"
    if place == 0:
        entering = build.entering(host_id)
        build.before(path.host, "either", "eventBasedGateway")
        for line in entering:
            build.reroute(line, target=gateway)
        build.line(gateway, host_id)
    box = build.placing.boxes[path.host.id]
    below = build.placing.exception_line.get(path.host.swimlane_id)
    event = build.add(
        "instead",
        "intermediateCatchEvent",
        Box(
            box.x + place * (EVENT_SIZE + CLEAR),
            below - EVENT_SIZE / 2 if below else box.bottom + 2 * CLEAR,
            EVENT_SIZE,
            EVENT_SIZE,
        ),
        path.steps[0],
        name=name,
        definition=definition,
    )
    build.line(gateway, event)
    return event


def _make_optional(build: _Builder, step: Node) -> None:
    """A diamond asking whether the step is needed, and a way past it."""
    step_id = element_id(step.id)
    onward = build.leaving(step_id, main_only=True)
    if len(onward) != 1:
        return
    either = f"either_{step.id.hex}"
    has_either = any(shape.id == either for shape in build.flow.shapes)
    front = either if has_either else step_id
    entering = build.entering(front)
    gateway = build.before(step, "needed", "exclusiveGateway", question_of(step))
    for line in entering:
        build.reroute(line, target=gateway)
    build.line(gateway, front, "Yes")
    build.line(gateway, onward[0].target, "No", finishes=onward[0].finishes)


def _answer_both_ways(build: _Builder, steps: list[Node]) -> None:
    """The way on from a decision is the answer its other way out is not."""
    for step in steps:
        if not asks(step):
            continue
        leaving = build.leaving(element_id(step.id))
        given = {line.label for line in leaving}
        for line in leaving:
            if line.label is None and len(leaving) == 2 and given & {"Yes", "No"}:
                line.label = "No" if "Yes" in given else "Yes"
                line.answer = True


def _diamond(x: float, y: float) -> Box:
    return Box(x, y, GATEWAY_SIZE, GATEWAY_SIZE)


def _wait_once_for_each(build: _Builder) -> None:
    """Diamonds where one of several lines arrives, ahead of those that wait for all.

    The second diamond around steps that happen together waits for every line
    into it. A step skipped, or mended after it failed, comes by one of two, and
    waiting for both would stop the process there. So would waiting, at the
    first diamond, for a way back that may never be taken.
    """
    for shape in [s for s in build.flow.shapes if s.tag == "parallelGateway"]:
        arriving = build.entering(shape.id)
        if shape.id.startswith("split"):
            if len(arriving) > 1:
                box = _diamond(shape.box.x - SLOT, shape.box.y)
                _meet_first(build, arriving, shape, shape.beside, box)
            continue
        by_step: dict[uuid.UUID, list[Line]] = {}
        for line in arriving:
            if line.finishes is not None:
                by_step.setdefault(line.finishes.id, []).append(line)
        crowded = [lines for lines in by_step.values() if len(lines) > 1]
        if crowded:
            shape.box = _diamond(shape.box.x + SLOT, shape.box.y)
        for lines in crowded:
            step = lines[0].finishes
            box = build.placing.boxes[step.id]
            y = box.middle[1] - GATEWAY_SIZE / 2
            _meet_first(build, lines, shape, step, _diamond(box.right + CLEAR, y))


def _meet_first(
    build: _Builder, lines: list[Line], shape: Shape, step: Node, box: Box
) -> None:
    kind = f"meet_{shape.id.split('_')[0]}"
    meeting = build.add(kind, "exclusiveGateway", box, step)
    for line in lines:
        build.reroute(line, target=meeting)
    build.line(meeting, shape.id)
