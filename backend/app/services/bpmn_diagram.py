"""Where everything in an exported BPMN file is drawn.

``bpmn_grid`` places the steps. This puts the process's own
pool around them, a pool for everybody the process deals with above or below
it, and the lines between, each from the edge of one shape to the edge of
another. Other tools draw exactly what they are given and tidy nothing.
"""
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field

from app.models import Node, ProcessMap, Swimlane, node_kinds
from app.schemas.document import StepDocument
from app.services import bpmn_documents, bpmn_grid, bpmn_lines
from app.services.bpmn_boxes import Box, element_id
from app.services.bpmn_documents import DocumentPage
from app.services.bpmn_flow import Flow
from app.services.bpmn_grid import Band, Placing

MARGIN = 40
#: BPMN writes a pool's and a lane's name sideways, along its left edge.
NAME_STRIP = 30
POOL_HEIGHT = 60
POOL_WIDTH = 200
POOL_GAP = 50
CLEAR = 20


@dataclass(frozen=True)
class Handover:
    """Another process, and what passes between it and this one."""

    map_id: uuid.UUID
    name: str
    what: str | None
    #: This process picks up from it, rather than handing over to it.
    incoming: bool


@dataclass(frozen=True)
class EventSaid:
    """What the process map says sets a process off, or happens at its end."""

    definition: str | None
    name: str | None


@dataclass(frozen=True)
class Pool:
    id: str
    name: str


@dataclass(frozen=True)
class Message:
    id: str
    source: str
    target: str
    name: str | None = None


@dataclass
class Page:
    """What happens inside one step, drawn on a page of its own."""

    boxes: dict[str, Box]
    routes: dict[str, list[tuple[float, float]]]


@dataclass
class Diagram:
    collaboration_id: str
    pool_id: str
    pools: list[Pool] = field(default_factory=list)
    messages: list[Message] = field(default_factory=list)
    events: dict[uuid.UUID, EventSaid] = field(default_factory=dict)
    boxes: dict[str, Box] = field(default_factory=dict)
    routes: dict[str, list[tuple[float, float]]] = field(default_factory=dict)
    lanes: dict[uuid.UUID, list[str]] = field(default_factory=dict)
    #: Pools and lanes, which BPMN has to be told lie on their side.
    horizontal: set[str] = field(default_factory=set)
    diamonds: set[str] = field(default_factory=set)
    #: One page for each step with steps inside it, by that step.
    pages: dict[str, Page] = field(default_factory=dict)
    #: Above each step that touches any.
    documents: dict[uuid.UUID, list[DocumentPage]] = field(default_factory=dict)

    def in_lane(self, lane_id: uuid.UUID) -> list[str]:
        return self.lanes.get(lane_id, [])


def arrange(
    process_map: ProcessMap,
    nodes: list[Node],
    lanes: list[Swimlane],
    flow: Flow,
    placing: Placing,
    handovers: Sequence[Handover],
    documents: Mapping[uuid.UUID, Sequence[StepDocument]] = {},
) -> Diagram:
    key = process_map.id.hex
    diagram = Diagram(f"collaboration_{key}", f"pool_{key}")
    drawn = [node for node in nodes if node.id in placing.boxes]
    for node in drawn:
        ref = element_id(node.id)
        diagram.boxes[ref] = placing.boxes[node.id]
        if node.kind == node_kinds.GATEWAY and node.subtype == node_kinds.EXCLUSIVE:
            diagram.diamonds.add(ref)
    for shape in flow.shapes:
        diagram.boxes[shape.id] = shape.box
        if shape.tag == "exclusiveGateway":
            diagram.diamonds.add(shape.id)

    _fill_lanes(diagram, drawn, flow, placing.bands)
    _draw_lines(diagram, drawn, flow, _add_documents(diagram, drawn, documents, diagram))
    frame = _draw_own_pool(diagram, lanes, placing.bands)
    _meet_others(diagram, process_map, drawn, handovers, frame)
    _turn_pages(diagram, nodes, placing, flow, documents)
    return diagram


def _add_documents(
    diagram: Diagram,
    steps: list[Node],
    documents: Mapping[uuid.UUID, Sequence[StepDocument]],
    onto: "Diagram | Page",
) -> list[Box]:
    """Each step's documents above it, on the map or on the page it is on.

    Returns the room they take up.
    """
    taken = []
    for step in steps:
        said = documents.get(step.id)
        if not said:
            continue
        pages = bpmn_documents.above(step, onto.boxes[element_id(step.id)], said)
        diagram.documents[step.id] = pages
        for page in pages:
            onto.boxes[page.id] = page.box
            onto.routes[page.line_id] = page.route
        taken.append(bpmn_documents.around(pages))
    return taken


def _turn_pages(
    diagram: Diagram,
    nodes: list[Node],
    placing: Placing,
    flow: Flow,
    documents: Mapping[uuid.UUID, Sequence[StepDocument]],
) -> None:
    """Steps with no place on the map are drawn inside the step they are part of."""
    inside: dict[uuid.UUID, list[Node]] = {}
    for node in nodes:
        if node.id not in placing.boxes and node.parent_node_id:
            inside.setdefault(node.parent_node_id, []).append(node)
    for parent_id, steps in inside.items():
        boxes = {
            element_id(step_id): box
            for step_id, box in bpmn_grid.inside(steps).items()
        }
        page = Page(
            boxes,
            {
                line.id: bpmn_lines.route(boxes[line.source], boxes[line.target])
                for line in flow.lines
                if line.source in boxes and line.target in boxes
            },
        )
        _add_documents(diagram, steps, documents, page)
        diagram.pages[element_id(parent_id)] = page


def _fill_lanes(
    diagram: Diagram, nodes: list[Node], flow: Flow, bands: dict[uuid.UUID, Band]
) -> None:
    """Which lane each shape is in: the one it says, or the one it stands on."""
    if not bands:
        return

    def lane_at(box: Box) -> uuid.UUID:
        y = box.middle[1]
        return min(
            bands,
            key=lambda lane: max(bands[lane].top - y, y - bands[lane].bottom, 0),
        )

    def put(ref: str, lane_id: uuid.UUID | None) -> None:
        found = lane_id if lane_id in bands else lane_at(diagram.boxes[ref])
        diagram.lanes.setdefault(found, []).append(ref)

    for node in nodes:
        if node.kind != node_kinds.ANNOTATION:
            put(element_id(node.id), node.swimlane_id)
    for shape in flow.shapes:
        put(shape.id, (shape.attached_to or shape.beside).swimlane_id)


def _draw_own_pool(
    diagram: Diagram, lanes: list[Swimlane], bands: dict[uuid.UUID, Band]
) -> Box:
    boxes = list(diagram.boxes.values()) or [Box(0, 0, POOL_WIDTH, POOL_HEIGHT)]
    left = min(box.x for box in boxes) - MARGIN
    right = max(box.right for box in boxes) + MARGIN
    top = min(box.y for box in boxes) - MARGIN
    bottom = max(box.bottom for box in boxes) + MARGIN
    if lanes:
        top, bottom = min(0, top), max(bands[lanes[-1].id].bottom, bottom)

    frame = Box(left - NAME_STRIP, top, right - left + NAME_STRIP, bottom - top)
    drawn = {diagram.pool_id: frame}
    for index, lane in enumerate(lanes):
        # The outer two reach to the edge of the pool, wherever that is.
        first, last = index == 0, index == len(lanes) - 1
        upper = top if first else bands[lane.id].top
        lower = bottom if last else bands[lane.id].bottom
        drawn[element_id(lane.id)] = Box(left, upper, right - left, lower - upper)
    diagram.horizontal.update(drawn)
    # Containers first: a tool that draws in order must not cover the steps.
    diagram.boxes = {**drawn, **diagram.boxes}
    return frame


# ------------------------------------------------------------- lines


def _draw_lines(
    diagram: Diagram, nodes: list[Node], flow: Flow, documents: list[Box]
) -> None:
    attached = {shape.id for shape in flow.shapes if shape.attached_to is not None}
    attached |= {
        element_id(node.id)
        for node in nodes
        if node_kinds.is_boundary(node.kind, node.subtype)
    }
    for line in flow.lines:
        source, target = diagram.boxes.get(line.source), diagram.boxes.get(line.target)
        if source is None or target is None:
            continue
        diagram.routes[line.id] = bpmn_lines.route(
            source,
            target,
            around=[
                *(b for b in diagram.boxes.values() if b not in (source, target)),
                *documents,
            ],
            leaves_below=line.source in attached,
            turns_off=line.label == "No",
        )
    for node in nodes:
        if node.kind == node_kinds.ANNOTATION and node.attached_to_node_id:
            source = diagram.boxes.get(element_id(node.attached_to_node_id))
            if source is not None:
                diagram.routes[note_line_id(node)] = bpmn_lines.route(
                    source, diagram.boxes[element_id(node.id)]
                )


def note_line_id(note: Node) -> str:
    return f"note_{note.id.hex}"


# ------------------------------------------------------- other people


@dataclass
class _Meeting:
    """One message between this process and somebody else."""

    pool: Pool
    #: The event or step that sends or receives it; none for the whole process.
    element: str | None
    incoming: bool
    what: str | None = None


def _meet_others(
    diagram: Diagram,
    process_map: ProcessMap,
    nodes: list[Node],
    handovers: Sequence[Handover],
    frame: Box,
) -> None:
    start = next((n for n in nodes if node_kinds.is_start(n.kind, n.subtype)), None)
    end = next((n for n in nodes if node_kinds.is_end(n.kind, n.subtype)), None)
    meetings = [
        *_at_the_start(diagram, process_map, start, handovers),
        *_at_the_end(diagram, process_map, end, handovers),
        *_along_the_way(nodes),
    ]
    if not meetings:
        return
    by_pool: dict[str, list[_Meeting]] = {}
    for meeting in meetings:
        by_pool.setdefault(meeting.pool.id, []).append(meeting)
    diagram.pools = [found[0].pool for found in by_pool.values()]
    below = {_pool_id(h.map_id.hex) for h in handovers if not h.incoming}
    _place_pools(diagram, by_pool, below, frame)
    for index, meeting in enumerate(meetings):
        _send(diagram, meeting, f"message_{index}_{process_map.id.hex}")


def _pool_id(name: str) -> str:
    return f"party_{uuid.uuid5(uuid.NAMESPACE_OID, name.strip().lower()).hex}"


def _party(name: str | None) -> Pool | None:
    spoken = (name or "").strip()
    return Pool(_pool_id(spoken), spoken) if spoken else None


def _at_the_start(
    diagram: Diagram, process_map: ProcessMap, start: Node | None, handovers
) -> list[_Meeting]:
    said = process_map.procedure or {}
    arrives = said.get("start_kind") == "message"
    party = _party(said.get("start_party")) if arrives else None
    comes_in = [h for h in handovers if h.incoming]
    definition = said.get("start_kind") or ("message" if comes_in else None)
    plain = start is not None and start.subtype == node_kinds.START_NORMAL
    if plain and (definition or said.get("start_name")):
        diagram.events[start.id] = EventSaid(definition, said.get("start_name"))
    # A message cannot arrive at a clock, so it arrives at the process.
    takes_it = (plain and definition == "message") or (
        start is not None and start.subtype == node_kinds.START_MESSAGE
    )
    element = element_id(start.id) if takes_it else None
    return [
        *([_Meeting(party, element, True)] if party else []),
        *(
            _Meeting(Pool(_pool_id(h.map_id.hex), h.name), element, True, h.what)
            for h in comes_in
        ),
    ]


def _at_the_end(
    diagram: Diagram, process_map: ProcessMap, end: Node | None, handovers
) -> list[_Meeting]:
    goes_out = [h for h in handovers if not h.incoming]
    name = (process_map.procedure or {}).get("end_name")
    plain = end is not None and end.subtype == node_kinds.END_NORMAL
    if plain and (goes_out or name):
        diagram.events[end.id] = EventSaid("message" if goes_out else None, name)
    sends = plain or (end is not None and end.subtype == node_kinds.END_MESSAGE)
    element = element_id(end.id) if sends else None
    return [
        _Meeting(Pool(_pool_id(h.map_id.hex), h.name), element, False, h.what)
        for h in goes_out
    ]


def _along_the_way(nodes: list[Node]) -> list[_Meeting]:
    """Steps and events that say who outside they write to or hear from."""
    found = []
    for node in nodes:
        data = node.data or {}
        party = _party(data.get(node_kinds.EXTERNAL_PARTICIPANT))
        if party is None:
            continue
        waits = (
            node.subtype == node_kinds.WAIT
            and data.get(node_kinds.WAITS_FOR) == node_kinds.TOLD
        )
        sends = node.subtype in (node_kinds.MESSAGE, node_kinds.END_MESSAGE)
        if waits or sends or node_kinds.carries_message(node.kind, node.subtype):
            found.append(_Meeting(party, element_id(node.id), not sends))
    return found


def _place_pools(
    diagram: Diagram,
    by_pool: dict[str, list[_Meeting]],
    below: set[str],
    frame: Box,
) -> None:
    """Above the process, or below it for those it hands over to.

    One that is met several times spans every meeting, on a row of its own if it
    has to. The rest go beside each other, as near as there is room.
    """
    taken: dict[bool, list[list[Box]]] = {True: [[]], False: [[]]}
    spans = {
        pool_id: sorted(
            diagram.boxes[meeting.element].middle[0]
            if meeting.element
            else frame.x + POOL_WIDTH / 2
            for meeting in meetings
        )
        for pool_id, meetings in by_pool.items()
    }
    for pool_id, met in sorted(
        spans.items(), key=lambda item: item[1][0] == item[1][-1]
    ):
        under = pool_id in below
        rows = taken[under]
        left = max(frame.x, met[0] - POOL_WIDTH / 2)
        width = met[-1] + POOL_WIDTH / 2 - left
        row = 0
        if met[0] == met[-1]:
            left, width = _nearest_gap(rows[0], left, frame.x), POOL_WIDTH
        else:
            while not _is_free(rows[row], left, width):
                row += 1
                if row == len(rows):
                    rows.append([])
        away = POOL_GAP + row * (POOL_HEIGHT + MARGIN)
        y = frame.bottom + away if under else frame.y - away - POOL_HEIGHT
        box = Box(left, y, width, POOL_HEIGHT)
        rows[row].append(box)
        diagram.boxes[pool_id] = box
        diagram.horizontal.add(pool_id)


def _is_free(row: list[Box], left: float, width: float) -> bool:
    return all(
        left >= box.right + CLEAR or left + width + CLEAR <= box.x for box in row
    )


def _nearest_gap(row: list[Box], left: float, edge: float) -> float:
    step = POOL_WIDTH + MARGIN
    places = [
        place
        for away in range(len(row) * 2 + 2)
        for place in (left - away * step, left + away * step)
        if place >= edge
    ] + [max((box.right for box in row), default=left) + MARGIN]
    return next(place for place in places if _is_free(row, place, POOL_WIDTH))


def _send(diagram: Diagram, meeting: _Meeting, message_id: str) -> None:
    ours = meeting.element or diagram.pool_id
    theirs, frame = diagram.boxes[meeting.pool.id], diagram.boxes[diagram.pool_id]
    box = diagram.boxes[ours]
    x = box.middle[0] if meeting.element else theirs.middle[0]
    above = theirs.y < box.y
    near, far = (box.y, theirs.bottom) if above else (box.bottom, theirs.y)
    points = [(x, far), (x, near)]
    if not theirs.x < x < theirs.right:
        # Each at a level of its own, or several would read as one line.
        level = 12 + len(diagram.messages) * 7 % (POOL_GAP - 20)
        across = frame.y - level if above else frame.bottom + level
        middle = theirs.middle[0]
        points = [(middle, far), (middle, across), (x, across), (x, near)]
    source, target = meeting.pool.id, ours
    if not meeting.incoming:
        points, source, target = points[::-1], ours, meeting.pool.id
    diagram.messages.append(Message(message_id, source, target, meeting.what))
    diagram.routes[message_id] = points
