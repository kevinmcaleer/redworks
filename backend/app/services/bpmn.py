"""BPMN 2.0 interchange: export with Diagram Interchange, normalizing import.

Blueprints stop being locked in. The export writes standard BPMN 2.0 —
process, lanes, flow nodes, sequence flows, and BPMNDI coordinates straight
from the layout — with everything BPMN has no vocabulary for (milestones,
documented properties, colours, custom numbers) carried in the documented
Redworks extension namespace (``design/bpmn-extension.md``), so a Redworks →
Redworks round trip is lossless and any other tool simply ignores the
extension, as the BPMN spec says it must.

The import normalizes the way Blueworks does: what Redworks curates away
(event gateways, data objects, exotic event flavours) becomes the nearest
supported element, and **every transformation lands in the per-import
report** — a file that imports silently changed is a file that lied.
"""
import io
import json
import uuid
import xml.etree.ElementTree as ET
from collections.abc import Sequence

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Edge,
    ElementPropertyValue,
    Milestone,
    Node,
    ProcessMap,
    PropertyDefinition,
    Swimlane,
    User,
    node_kinds,
)
from app.schemas.canvas import (
    CanvasEdge,
    CanvasMilestone,
    CanvasNode,
    CanvasSave,
    CanvasSwimlane,
)
from app.schemas.document import StepDocument
from app.services import (
    bpmn_boxes,
    bpmn_diagram,
    bpmn_documents,
    bpmn_flow,
    bpmn_grid,
    step_documents,
)
from app.services import canvas as canvas_service
from app.services import generation, paths
from app.services.bpmn_boxes import element_id as _ncname
from app.services.layout import NODE_HEIGHT, NODE_WIDTH
from app.services import snapshots as snapshots_service
from app.services.bpmn_diagram import Handover
from app.services.bpmn_documents import DocumentPage

BPMN = "http://www.omg.org/spec/BPMN/20100524/MODEL"
BPMNDI = "http://www.omg.org/spec/BPMN/20100524/DI"
DC = "http://www.omg.org/spec/DD/20100524/DC"
DI = "http://www.omg.org/spec/DD/20100524/DI"
RW = "https://redworks.dev/schema/bpmn-extension/1.0"

NS = {"bpmn": BPMN, "bpmndi": BPMNDI, "dc": DC, "di": DI, "rw": RW}

for prefix, url in NS.items():
    ET.register_namespace(prefix if prefix != "bpmn" else "", url)

#: activity subtype -> BPMN element, both directions.
TASK_OF_SUBTYPE = {
    node_kinds.NORMAL: "task",
    "user": "userTask",
    "service": "serviceTask",
    "robot": "scriptTask",
    node_kinds.MESSAGE: "sendTask",
}
SUBTYPE_OF_TASK = {
    **{value: key for key, value in TASK_OF_SUBTYPE.items()},
    "businessRuleTask": node_kinds.DECISION,
}

#: Steps written as an element that means something else, or nothing so exact,
#: when it is read back. ``rw:display`` carries the subtype so that it survives.
NAMED_IN_EXTENSION = (node_kinds.CHECK, node_kinds.WAIT)

#: Keys in a step's data that name another step.
STEP_REFERENCES = (node_kinds.NO_TO, node_kinds.THEN_TO)

GATEWAY_OF_SUBTYPE = {
    "exclusive": "exclusiveGateway",
    "parallel": "parallelGateway",
    "inclusive": "inclusiveGateway",
}
SUBTYPE_OF_GATEWAY = {value: key for key, value in GATEWAY_OF_SUBTYPE.items()}


EVENT_FLAVOURS = {"message", "timer", "error"}

#: The ``edge_type`` a line has when nobody has said otherwise.
DRAWN = "default"


def _q(namespace: str, tag: str) -> str:
    return f"{{{namespace}}}{tag}"


# ------------------------------------------------------------------- export


async def export_bpmn(
    db: AsyncSession,
    process_map: ProcessMap,
    handovers: Sequence[Handover] = (),
) -> bytes:
    """``handovers`` is the other processes the reader may know about."""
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
    lanes = list(
        await db.scalars(
            select(Swimlane)
            .where(Swimlane.map_id == process_map.id)
            .order_by(Swimlane.order_index, Swimlane.id)
        )
    )
    milestones = list(
        await db.scalars(
            select(Milestone)
            .where(Milestone.map_id == process_map.id)
            .order_by(Milestone.order_index, Milestone.id)
        )
    )
    values = list(
        await db.scalars(
            select(ElementPropertyValue).where(
                ElementPropertyValue.target_id.in_(
                    [node.id for node in nodes] or [uuid.uuid4()]
                )
            )
        )
    )
    keys = {
        definition.id: definition.key
        for definition in await db.scalars(select(PropertyDefinition))
    }

    definitions = ET.Element(
        _q(BPMN, "definitions"),
        {
            "id": f"definitions_{process_map.id.hex}",
            "targetNamespace": "https://redworks.dev/bpmn",
            "exporter": "Redworks",
            "exporterVersion": "1.0",
        },
    )

    ordered = generation.flow_order(
        [node for node in nodes if node.kind == node_kinds.ACTIVITY], milestones
    )
    found = paths.exception_paths(
        ordered,
        _first(nodes, node_kinds.is_start),
        _first(nodes, node_kinds.is_end),
    )
    documents = await step_documents.read(db, [node.id for node in nodes])
    arranged = bpmn_grid.is_arranged(nodes, edges, lanes)
    placing = (
        bpmn_grid.as_stored(nodes, milestones, lanes)
        if arranged
        else bpmn_grid.in_columns(
            nodes,
            lanes,
            ordered,
            found,
            {ref: bpmn_documents.room_for(said) for ref, said in documents.items()},
        )
    )
    flow = bpmn_flow.expand(edges, ordered, found, placing)
    diagram = bpmn_diagram.arrange(
        process_map, nodes, lanes, flow, placing, handovers, documents
    )
    _export_collaboration(definitions, process_map, diagram)

    process = ET.SubElement(
        definitions,
        _q(BPMN, "process"),
        {
            "id": _ncname(process_map.id),
            "name": process_map.name,
            "isExecutable": "false",
        },
    )
    if process_map.documentation:
        doc = ET.SubElement(process, _q(BPMN, "documentation"))
        doc.text = process_map.documentation

    # Milestones — BPMN has no word for them; the extension carries them.
    process_ext = ET.SubElement(process, _q(BPMN, "extensionElements"))
    for milestone in milestones:
        ET.SubElement(
            process_ext,
            _q(RW, "milestone"),
            {
                "id": _ncname(milestone.id),
                "name": milestone.name,
                **({"color": milestone.color} if milestone.color else {}),
                "orderIndex": str(milestone.order_index),
            },
        )

    if lanes:
        lane_set = ET.SubElement(
            process, _q(BPMN, "laneSet"), {"id": "lanes"}
        )
        for lane in lanes:
            lane_el = ET.SubElement(
                lane_set,
                _q(BPMN, "lane"),
                {"id": _ncname(lane.id), "name": lane.name},
            )
            for element in diagram.in_lane(lane.id):
                ref = ET.SubElement(lane_el, _q(BPMN, "flowNodeRef"))
                ref.text = element

    values_by_node: dict[uuid.UUID, list] = {}
    for value in values:
        values_by_node.setdefault(value.target_id, []).append(value)

    writer = _NodeWriter(process, keys, diagram, flow, placing if not arranged else None)
    for node in _outermost_first(nodes):
        writer.write(node, values_by_node.get(node.id, []))
    _export_documents(process, diagram)
    for shape in flow.shapes:
        _export_shape(process, shape, flow)
    for line in flow.lines:
        _export_line(writer.holds(line.source), line)

    # Lines drawn some other way, for reading the file back as it was.
    for edge in flow.replaced:
        ET.SubElement(
            process_ext,
            _q(RW, "flow"),
            {
                "id": _ncname(edge.id),
                "sourceRef": _ncname(edge.source_node_id),
                "targetRef": _ncname(edge.target_node_id),
                "type": edge.edge_type,
                **({"name": edge.label} if edge.label else {}),
            },
        )
    if len(process_ext) == 0:
        process.remove(process_ext)

    _export_di(definitions, diagram)

    out = io.BytesIO()
    ET.ElementTree(definitions).write(out, xml_declaration=True, encoding="UTF-8")
    return out.getvalue()


def _first(nodes: list[Node], is_it) -> Node | None:
    return next((n for n in nodes if is_it(n.kind, n.subtype)), None)


def _export_collaboration(definitions, process_map: ProcessMap, diagram) -> None:
    """The process as one pool, with everybody it deals with as others."""
    collaboration = ET.SubElement(
        definitions, _q(BPMN, "collaboration"), {"id": diagram.collaboration_id}
    )
    ET.SubElement(
        collaboration,
        _q(BPMN, "participant"),
        {
            "id": diagram.pool_id,
            "name": process_map.name,
            "processRef": _ncname(process_map.id),
        },
    )
    for pool in diagram.pools:
        ET.SubElement(
            collaboration,
            _q(BPMN, "participant"),
            {"id": pool.id, "name": pool.name},
        )
    for message in diagram.messages:
        ET.SubElement(
            collaboration,
            _q(BPMN, "messageFlow"),
            {
                "id": message.id,
                "sourceRef": message.source,
                "targetRef": message.target,
                **({"name": message.name} if message.name else {}),
            },
        )


def _define_event(element, definition: str | None) -> None:
    """What triggers an event. BPMN wants it after everything else inside one."""
    if definition in EVENT_FLAVOURS:
        ET.SubElement(
            element,
            _q(BPMN, f"{definition}EventDefinition"),
            {"id": f"{element.get('id')}_when"},
        )


def _add_ends(element, flow: bpmn_flow.Flow) -> None:
    """Which lines meet an element. Other tools read its place in the flow here."""
    ref = element.get("id")
    for tag, end in (("incoming", "target"), ("outgoing", "source")):
        for line in flow.lines:
            if getattr(line, end) == ref:
                ET.SubElement(element, _q(BPMN, tag)).text = line.id


def _export_shape(process, shape: bpmn_flow.Shape, flow: bpmn_flow.Flow) -> None:
    """A shape the steps imply, marked so that an import can leave it out."""
    attrs = {"id": shape.id}
    if shape.name:
        attrs["name"] = shape.name
    if shape.attached_to is not None:
        attrs["attachedToRef"] = _ncname(shape.attached_to.id)
        attrs["cancelActivity"] = str(shape.interrupting).lower()
    element = ET.SubElement(process, _q(BPMN, shape.tag), attrs)
    _mark_as_implied(element)
    _add_ends(element, flow)
    _define_event(element, shape.definition)


def _export_documents(process, diagram: bpmn_diagram.Diagram) -> None:
    """Each document once. Its pages are drawn with the steps that touch it."""
    known = {
        bpmn_documents.object_id(page.said): page.said.name
        for pages in diagram.documents.values()
        for page in pages
    }
    for ref, name in known.items():
        element = ET.SubElement(
            process, _q(BPMN, "dataObject"), {"id": ref, "name": name}
        )
        _mark_as_implied(element)


def _mark_as_implied(element) -> None:
    """An import leaves this out: the steps already say as much."""
    extension = ET.SubElement(element, _q(BPMN, "extensionElements"))
    ET.SubElement(extension, _q(RW, "display"), {"implied": "true"})


def _export_page(process, step, page: DocumentPage) -> None:
    """One document as a step finds or leaves it, and the arrow between them."""
    element = ET.SubElement(
        process,
        _q(BPMN, "dataObjectReference"),
        {
            "id": page.id,
            "name": page.said.name,
            "dataObjectRef": bpmn_documents.object_id(page.said),
        },
    )
    _mark_as_implied(element)
    if page.state:
        ET.SubElement(
            element,
            _q(BPMN, "dataState"),
            {"id": f"{page.id}_state", "name": page.state},
        )
    if _takes_data(step):
        return
    ends = (page.id, step.get("id"))
    source, target = ends if page.is_read else ends[::-1]
    ET.SubElement(
        process,
        _q(BPMN, "association"),
        {
            "id": page.line_id,
            "sourceRef": source,
            "targetRef": target,
            "associationDirection": "One",
        },
    )


def _takes_data(step) -> bool:
    """BPMN's own arrows for data join activities, not diamonds or circles."""
    return step.tag.lower().endswith(("task", "subprocess", "callactivity"))


def _export_data_arrows(step, pages: list[DocumentPage]) -> None:
    if not pages or not _takes_data(step):
        return
    reads = [page for page in pages if page.is_read]
    # BPMN wants an arrow in to end at something the step holds.
    inside = f"{step.get('id')}_reads"
    if reads:
        ET.SubElement(
            step, _q(BPMN, "property"), {"id": inside, "name": "Documents"}
        )
    for page in reads + [page for page in pages if not page.is_read]:
        tag = "dataInputAssociation" if page.is_read else "dataOutputAssociation"
        arrow = ET.SubElement(step, _q(BPMN, tag), {"id": page.line_id})
        if page.is_read:
            ET.SubElement(arrow, _q(BPMN, "sourceRef")).text = page.id
        target = inside if page.is_read else page.id
        ET.SubElement(arrow, _q(BPMN, "targetRef")).text = target


def _export_line(process, line: bpmn_flow.Line) -> None:
    flow = ET.SubElement(
        process,
        _q(BPMN, "sequenceFlow"),
        {"id": line.id, "sourceRef": line.source, "targetRef": line.target},
    )
    if line.label:
        flow.set("name", line.label)
    if line.edge is not None and line.edge.edge_type != DRAWN:
        extension = ET.SubElement(flow, _q(BPMN, "extensionElements"))
        told = {"type": line.edge.edge_type}
        if line.answer:
            told["implied"] = "name"
        ET.SubElement(extension, _q(RW, "line"), told)


def _data_to_export(node: Node) -> str | None:
    """What the process map knows about a step, naming steps as the file does."""
    data = {
        key: value
        for key, value in (node.data or {}).items()
        if key != node_kinds.COPIED_FROM
    }
    for key in STEP_REFERENCES:
        if data.get(key) and data[key] != node_kinds.THE_END:
            data[key] = _ncname(data[key])
    return json.dumps(data, sort_keys=True) if data else None


def _outermost_first(nodes: list[Node]) -> list[Node]:
    """Every step after the one it is inside."""
    by_id = {node.id: node for node in nodes}

    def depth(node: Node) -> int:
        parent = by_id.get(node.parent_node_id)
        return 0 if parent is None else 1 + depth(parent)

    return sorted(nodes, key=depth)


class _NodeWriter:
    """Writes each stored shape, inside the step it is part of."""

    def __init__(
        self,
        process,
        keys: dict,
        diagram: bpmn_diagram.Diagram,
        flow: bpmn_flow.Flow,
        moved: bpmn_grid.Placing | None,
    ):
        self.process = process
        self.keys = keys
        self.diagram = diagram
        self.flow = flow
        #: Set when the file draws steps somewhere other than the editor does.
        self.moved = moved
        self.written: dict[str, ET.Element] = {}
        self.holder = {
            ref: parent for parent, page in diagram.pages.items() for ref in page.boxes
        }

    def holds(self, ref: str) -> ET.Element:
        """The process, or the step that this one is inside."""
        return self.written.get(self.holder.get(ref, ""), self.process)

    def write(self, node: Node, values: list) -> None:
        if node.kind == node_kinds.ANNOTATION:
            _export_note(self.process, node)
            return
        ref = _ncname(node.id)
        attrs = {"id": ref, **({"name": node.label} if node.label else {})}
        said = self.diagram.events.get(node.id)
        definition = said.definition if said else _definition_of(node)
        if said and said.name:
            attrs["name"] = said.name

        holds_steps = ref in self.diagram.pages
        process = self.holds(ref)
        if node.kind == node_kinds.GATEWAY:
            tag = GATEWAY_OF_SUBTYPE.get(node.subtype, "exclusiveGateway")
            element = ET.SubElement(process, _q(BPMN, tag), attrs)
        elif node.kind == node_kinds.EVENT:
            element = _export_event(process, node, attrs)
        else:
            element = _export_step(process, node, attrs, holds_steps)
        self.written[ref] = element

        pages = self.diagram.documents.get(node.id, [])
        _describe(
            element,
            node,
            values,
            self.keys,
            self._display(node, holds_steps),
            [page.said for page in pages],
        )
        _add_ends(element, self.flow)
        _export_data_arrows(element, pages)
        for page in pages:
            _export_page(process, element, page)
        if node.kind == node_kinds.ACTIVITY:
            _mark_as_repeated(element, node)
        _define_event(element, definition)

    def _display(self, node: Node, holds_steps: bool) -> dict[str, str]:
        """What BPMN has no word for, or says less exactly."""
        told = _display_attrs(node)
        if holds_steps and node.subtype != node_kinds.SUBPROCESS:
            told["step"] = node.subtype
        if node.id in self.diagram.events:
            told.update(event=node.subtype, label=node.label or "")
        if self.moved is not None:
            told["at"] = " ".join(
                str(part)
                for part in (
                    node.position_x,
                    node.position_y,
                    node.width or NODE_WIDTH,
                    node.height or NODE_HEIGHT,
                )
            )
        return told


def _export_note(process, node: Node) -> None:
    annotation = ET.SubElement(
        process, _q(BPMN, "textAnnotation"), {"id": _ncname(node.id)}
    )
    ET.SubElement(annotation, _q(BPMN, "text")).text = node.label or ""
    if node.attached_to_node_id:
        ET.SubElement(
            process,
            _q(BPMN, "association"),
            {
                "id": bpmn_diagram.note_line_id(node),
                "sourceRef": _ncname(node.attached_to_node_id),
                "targetRef": _ncname(node.id),
            },
        )


def _export_step(process, node: Node, attrs: dict, holds_steps: bool):
    if holds_steps:
        tag = "subProcess"
    elif node.linked_map_id:
        attrs["calledElement"] = _ncname(node.linked_map_id)
        tag = "callActivity"
    elif node.subtype == node_kinds.SUBPROCESS:
        tag = "subProcess"
    elif node.subtype == node_kinds.WAIT:
        tag = "intermediateCatchEvent"
    elif bpmn_boxes.asks(node):
        tag = "exclusiveGateway"
    else:
        tag = TASK_OF_SUBTYPE.get(node.subtype, "task")
    return ET.SubElement(process, _q(BPMN, tag), attrs)


def _display_attrs(node: Node) -> dict[str, str]:
    told = {
        "color": node.color,
        "number": node.custom_number,
        "milestoneRef": _ncname(node.milestone_id) if node.milestone_id else None,
        "participant": node.participant,
        "parentRef": _ncname(node.parent_node_id) if node.parent_node_id else None,
        "data": _data_to_export(node),
    }
    if node.kind == node_kinds.ACTIVITY:
        told["order"] = str(node.order_index)
        named = node.subtype in NAMED_IN_EXTENSION or bpmn_boxes.asks(node)
        if named or (node.linked_map_id and node.subtype != node_kinds.SUBPROCESS):
            told["step"] = node.subtype
    return {key: value for key, value in told.items() if value}


def _describe(
    element,
    node: Node,
    values: list,
    keys: dict,
    display: dict[str, str],
    documents: list[StepDocument],
) -> None:
    if node.documentation:
        doc = ET.SubElement(element, _q(BPMN, "documentation"))
        doc.text = node.documentation

    extension = ET.SubElement(element, _q(BPMN, "extensionElements"))
    if display:
        ET.SubElement(extension, _q(RW, "display"), display)
    for value in values:
        key = keys.get(value.definition_id)
        if key is None:
            continue
        stored = (
            value.value_text
            if value.value_text is not None
            else value.value_number
            if value.value_number is not None
            else value.value_date
        )
        ET.SubElement(
            extension,
            _q(RW, "property"),
            {"key": key, "value": str(stored), "position": str(value.position)},
        )
    for said in documents:
        ET.SubElement(
            extension,
            _q(RW, "document"),
            {
                "name": said.name,
                "action": said.action,
                **({"status": said.status} if said.status else {}),
            },
        )
    if len(extension) == 0:
        element.remove(extension)


def _definition_of(node: Node) -> str | None:
    if node.kind == node_kinds.EVENT:
        return node.subtype.split("_", 1)[-1]
    if node.kind == node_kinds.ACTIVITY and node.subtype == node_kinds.WAIT:
        arrives = (node.data or {}).get(node_kinds.WAITS_FOR) == node_kinds.TOLD
        return "message" if arrives else "timer"
    return None


_REPEATS = {
    node_kinds.LOOP_SIMPLE: "standardLoopCharacteristics",
    node_kinds.LOOP_MULTI_INSTANCE: "multiInstanceLoopCharacteristics",
}


def _mark_as_repeated(element, node: Node) -> None:
    tag = _REPEATS.get((node.data or {}).get(node_kinds.LOOP_MARKER))
    if tag and bpmn_boxes.size_in_bpmn(node) is None:
        ET.SubElement(element, _q(BPMN, tag))


def _export_event(process, node: Node, attrs: dict):
    subtype = node.subtype
    if node_kinds.is_start(node.kind, subtype):
        return ET.SubElement(process, _q(BPMN, "startEvent"), attrs)
    if subtype.startswith("end_"):
        return ET.SubElement(process, _q(BPMN, "endEvent"), attrs)
    if subtype.startswith("boundary_"):
        if node.attached_to_node_id:
            attrs["attachedToRef"] = _ncname(node.attached_to_node_id)
        if (node.data or {}).get(node_kinds.INTERRUPTING) is False:
            attrs["cancelActivity"] = "false"
        return ET.SubElement(process, _q(BPMN, "boundaryEvent"), attrs)
    return ET.SubElement(process, _q(BPMN, "intermediateCatchEvent"), attrs)


def _export_di(definitions, diagram: bpmn_diagram.Diagram) -> None:
    """Diagram Interchange: where everything is drawn."""
    plane = _add_plane(definitions, "diagram", diagram.collaboration_id)
    names = {
        page.id: page.name_box for pages in diagram.documents.values() for page in pages
    }
    for ref, box in diagram.boxes.items():
        shape = _draw_shape(plane, ref, box, names.get(ref))
        if ref in diagram.horizontal:
            shape.set("isHorizontal", "true")
        if ref in diagram.diamonds:
            shape.set("isMarkerVisible", "true")
        if ref in diagram.pages:
            shape.set("isExpanded", "false")
    for ref, points in diagram.routes.items():
        _draw_line(plane, ref, points)
    for parent, page in diagram.pages.items():
        plane = _add_plane(definitions, f"{parent}_page", parent)
        for ref, box in page.boxes.items():
            _draw_shape(plane, ref, box, names.get(ref))
        for ref, points in page.routes.items():
            _draw_line(plane, ref, points)


def _add_plane(definitions, diagram_id: str, shows: str):
    drawing = ET.SubElement(definitions, _q(BPMNDI, "BPMNDiagram"), {"id": diagram_id})
    return ET.SubElement(
        drawing,
        _q(BPMNDI, "BPMNPlane"),
        {"id": f"{diagram_id}_plane", "bpmnElement": shows},
    )


def _draw_shape(
    plane, ref: str, box: bpmn_boxes.Box, name_box: bpmn_boxes.Box | None = None
):
    shape = ET.SubElement(
        plane, _q(BPMNDI, "BPMNShape"), {"id": f"{ref}_shape", "bpmnElement": ref}
    )
    _add_bounds(shape, box)
    if name_box is not None:
        _add_bounds(ET.SubElement(shape, _q(BPMNDI, "BPMNLabel")), name_box)
    return shape


def _add_bounds(element, box: bpmn_boxes.Box) -> None:
    ET.SubElement(
        element,
        _q(DC, "Bounds"),
        {key: str(getattr(box, key)) for key in ("x", "y", "width", "height")},
    )


def _draw_line(plane, ref: str, points: list[tuple[float, float]]) -> None:
    edge = ET.SubElement(
        plane, _q(BPMNDI, "BPMNEdge"), {"id": f"{ref}_edge", "bpmnElement": ref}
    )
    for x, y in points:
        ET.SubElement(edge, _q(DI, "waypoint"), {"x": str(x), "y": str(y)})


# ------------------------------------------------------------------- import


#: Flow-node tags Redworks keeps as-is (mapped), and what they become.
NORMALIZATIONS = {
    "eventBasedGateway": "an event gateway became a normal activity",
    "complexGateway": "a complex gateway became an exclusive gateway",
    "dataObjectReference": "a data object became a normal activity",
    "dataObject": "a data object became a normal activity",
    "dataStoreReference": "a data store became a normal activity",
    "receiveTask": "a receive task became a normal task",
    "manualTask": "a manual task became a user task",
    "transaction": "a transaction became a subprocess",
    "adHocSubProcess": "an ad-hoc subprocess became a subprocess",
    "intermediateThrowEvent": "a throw event became an intermediate message event",
}



class ImportedBlueprint:
    def __init__(self, process_map: ProcessMap, report: list[str]) -> None:
        self.process_map = process_map
        self.report = report


async def import_bpmn(
    db: AsyncSession,
    organization_id: uuid.UUID,
    user: User,
    content: bytes,
    *,
    space_id: uuid.UUID | None = None,
) -> ImportedBlueprint:
    """One BPMN file becomes one new blueprint, with the report of what changed."""
    try:
        root = ET.fromstring(content)
    except ET.ParseError as broken:
        raise ValueError(f"Not well-formed XML: {broken}") from broken

    process = root.find(f"{_q(BPMN, 'process')}")
    if process is None:
        raise ValueError("No BPMN process found in the file.")

    report: list[str] = []
    name = process.get("name") or "Imported process"

    bounds = _read_di(root)
    lanes = _read_lanes(process)
    milestones_ext = process.findall(
        f"{_q(BPMN, 'extensionElements')}/{_q(RW, 'milestone')}"
    )

    payload_lanes: list[CanvasSwimlane] = []
    lane_of_node: dict[str, str] = {}
    if lanes:
        for index, (lane_id, lane_name, node_refs) in enumerate(lanes):
            payload_lanes.append(
                CanvasSwimlane(local_id=lane_id, name=lane_name or f"Lane {index + 1}", order_index=index)
            )
            for ref in node_refs:
                lane_of_node[ref] = lane_id
    else:
        payload_lanes.append(CanvasSwimlane(local_id="lane-unassigned", name="Unassigned"))
        report.append(
            "the file has no lanes — everything landed in an Unassigned swimlane"
        )

    payload_milestones: list[CanvasMilestone] = []
    if milestones_ext:
        for index, entry in enumerate(milestones_ext):
            payload_milestones.append(
                CanvasMilestone(
                    local_id=entry.get("id") or f"milestone-{index}",
                    name=entry.get("name") or f"Milestone {index + 1}",
                    color=entry.get("color"),
                    order_index=int(entry.get("orderIndex", index)),
                )
            )
    else:
        payload_milestones.append(
            CanvasMilestone(local_id="milestone-imported", name="Imported")
        )
        report.append("no milestones in the file — one 'Imported' milestone created")

    default_milestone = payload_milestones[0].local_id
    known_milestones = {milestone.local_id for milestone in payload_milestones}

    payload_nodes: list[CanvasNode] = []
    properties_of: dict[str, list[tuple[str, str, int]]] = {}
    documents_of: dict[str, list[StepDocument]] = {}
    annotations: list[tuple[str, str, ET.Element]] = []
    associations: list[ET.Element] = []
    #: Shapes the export added around steps that already say as much.
    implied: set[str] = set()
    fallback_position = [0]

    def position_of(ref: str) -> tuple[float, float, float | None, float | None]:
        if ref in bounds:
            x, y, w, h = bounds[ref]
            return x, y, w, h
        fallback_position[0] += 1
        report_missing = "no diagram coordinates for some elements — grid positions assigned"
        if report_missing not in report:
            report.append(report_missing)
        return 180.0 * fallback_position[0], 100.0, None, None

    def local_tag(element: ET.Element) -> str:
        return element.tag.split("}", 1)[-1]

    for parent_ref, element in _elements_of(process):
        tag = local_tag(element)
        ref = element.get("id") or f"gen-{uuid.uuid4()}"
        label = element.get("name")

        if tag in ("laneSet", "sequenceFlow", "extensionElements", "documentation"):
            continue
        if _display_of(element).get("implied"):
            implied.add(ref)
            continue
        if tag == "textAnnotation":
            text = element.findtext(_q(BPMN, "text")) or label or ""
            annotations.append((ref, text, element))
            continue
        if tag == "association":
            associations.append(element)
            continue

        extension = element.find(_q(BPMN, "extensionElements"))
        display = _display_of(element)
        step, event = display.get("step"), display.get("event")
        if node_kinds.is_valid(node_kinds.ACTIVITY, step):
            kind, subtype = node_kinds.ACTIVITY, step
        elif node_kinds.is_valid(node_kinds.EVENT, event):
            kind, subtype, label = node_kinds.EVENT, event, display.get("label")
        else:
            kind, subtype = _normalize(tag, element, report)
        if kind is None:
            report.append(f"'{tag}' is not supported and was skipped")
            continue

        x, y, width, height = position_of(ref)
        if display.get("at"):
            x, y, width, height = _place_from(display["at"], (x, y, width, height))
        elif step:
            x, y, width, height = _as_a_step(x, y, width, height)
        milestone_ref = display.get("milestoneRef")

        node = CanvasNode(
            local_id=ref,
            kind=kind,
            subtype=subtype,
            label=label,
            participant=display.get("participant"),
            custom_number=display.get("number"),
            color=display.get("color"),
            position_x=x,
            position_y=y,
            width=width,
            height=height,
            swimlane_local_id=lane_of_node.get(ref)
            or (payload_lanes[0].local_id if not lanes else None),
            milestone_local_id=(
                milestone_ref
                if milestone_ref in known_milestones
                else (default_milestone if kind == node_kinds.ACTIVITY else None)
            ),
            parent_local_id=display.get("parentRef") or parent_ref,
            attached_to_local_id=element.get("attachedToRef"),
            data=_data_from(element, display),
            order_index=_order_of(display, len(payload_nodes)),
        )
        payload_nodes.append(node)

        if extension is not None:
            documents_of[ref] = _documents_told(extension)
            for prop in extension.findall(_q(RW, "property")):
                properties_of.setdefault(ref, []).append(
                    (
                        prop.get("key", ""),
                        prop.get("value", ""),
                        int(prop.get("position", 0)),
                    )
                )

        documentation = element.findtext(_q(BPMN, "documentation"))
        if documentation:
            properties_of.setdefault(ref, []).append(("__doc__", documentation, -1))

    attached_of_annotation = {}
    for association in associations:
        attached_of_annotation[association.get("targetRef")] = association.get(
            "sourceRef"
        )
    for ref, text, _element in annotations:
        x, y, _w, _h = position_of(ref)
        payload_nodes.append(
            CanvasNode(
                local_id=ref,
                kind=node_kinds.ANNOTATION,
                subtype=node_kinds.TEXT,
                label=text,
                position_x=x,
                position_y=y,
                attached_to_local_id=attached_of_annotation.get(ref),
            )
        )

    known_nodes = {node.local_id for node in payload_nodes}
    payload_edges: list[CanvasEdge] = []
    stored = process.findall(f"{_q(BPMN, 'extensionElements')}/{_q(RW, 'flow')}")
    for flow in [*process.iter(_q(BPMN, "sequenceFlow")), *stored]:
        source = flow.get("sourceRef")
        target = flow.get("targetRef")
        if source in implied or target in implied:
            continue
        if source not in known_nodes or target not in known_nodes:
            report.append(
                "a sequence flow referenced a skipped element and was dropped"
            )
            continue
        line = _line_told(flow)
        payload_edges.append(
            CanvasEdge(
                local_id=flow.get("id") or f"flow-{uuid.uuid4()}",
                source_local_id=source,
                target_local_id=target,
                label=None if line.get("implied") == "name" else flow.get("name"),
                edge_type=flow.get("type") or line.get("type") or DRAWN,
            )
        )
    for other in root.iter(_q(BPMN, "participant")):
        if other.get("processRef") is None:
            report.append(
                f"'{other.get('name') or 'another pool'}' is outside this process, "
                "so its links were not recreated"
            )

    # Boundary events whose activity was skipped cannot stay attached.
    for node in payload_nodes:
        if node.attached_to_local_id and node.attached_to_local_id not in known_nodes:
            node.attached_to_local_id = None
        if node.parent_local_id and node.parent_local_id not in known_nodes:
            node.parent_local_id = None

    process_map = ProcessMap(
        organization_id=organization_id,
        created_by=user.id,
        name=await snapshots_service.free_name(db, organization_id, name),
        space_id=space_id,
    )
    db.add(process_map)
    await db.flush()

    save = CanvasSave(
        version=process_map.version,
        swimlanes=payload_lanes,
        milestones=payload_milestones,
        nodes=payload_nodes,
        edges=payload_edges,
    )
    result = await canvas_service.save_canvas(db, process_map.id, save)

    for ref, said in documents_of.items():
        if said and ref in result.node_ids:
            await step_documents.write(
                db, organization_id, result.node_ids[ref], said
            )
    await _point_steps_at_each_other(db, result.node_ids)
    await _apply_imported_properties(
        db, process_map, result, properties_of, report
    )
    await db.flush()
    return ImportedBlueprint(process_map, report)


def _display_of(element: ET.Element) -> dict[str, str]:
    """What Redworks wrote about an element, if Redworks wrote it."""
    found = element.find(f"{_q(BPMN, 'extensionElements')}/{_q(RW, 'display')}")
    return dict(found.attrib) if found is not None else {}


def _documents_told(extension: ET.Element) -> list[StepDocument]:
    """What a step does to documents, leaving out what no longer makes sense."""
    found = []
    for told in extension.findall(_q(RW, "document")):
        try:
            found.append(
                StepDocument(
                    name=told.get("name", ""),
                    action=told.get("action", ""),
                    status=told.get("status"),
                )
            )
        except ValidationError:
            continue
    return found


def _line_told(flow: ET.Element) -> dict[str, str]:
    found = flow.find(f"{_q(BPMN, 'extensionElements')}/{_q(RW, 'line')}")
    return dict(found.attrib) if found is not None else {}


def _elements_of(holder: ET.Element, ref: str | None = None):
    """Everything in a process, with the step each thing is inside."""
    inside = ref is not None
    for element in holder:
        name = element.tag.split("}", 1)[-1]
        if inside and name in _ABOUT_A_STEP:
            continue
        yield ref, element
        if name in _HOLDS_STEPS:
            yield from _elements_of(element, element.get("id"))


_HOLDS_STEPS = ("subProcess", "transaction", "adHocSubProcess")
#: Found in a subprocess, but about it rather than inside it.
_ABOUT_A_STEP = (
    "incoming",
    "outgoing",
    "ioSpecification",
    "property",
    "dataInputAssociation",
    "dataOutputAssociation",
    "standardLoopCharacteristics",
    "multiInstanceLoopCharacteristics",
    "completionCondition",
)


def _place_from(said: str, drawn: tuple) -> tuple:
    try:
        x, y, width, height = (float(part) for part in said.split())
    except ValueError:
        return drawn
    return x, y, width, height


def _as_a_step(x: float, y: float, width: float | None, height: float | None):
    """Steps drawn small in BPMN are the size of any other step here."""
    if width is None or height is None or width > NODE_HEIGHT:
        return x, y, width, height
    return (
        x + width / 2 - NODE_WIDTH / 2,
        y + height / 2 - NODE_HEIGHT / 2,
        NODE_WIDTH,
        NODE_HEIGHT,
    )


def _order_of(display: dict[str, str], place: int) -> int:
    """Where a step comes in its phase: as it says, or as the file lists it."""
    said = display.get("order", "")
    return int(said) if said.isdecimal() else place


_LOOP_OF_TAG = {
    "standardLoopCharacteristics": node_kinds.LOOP_SIMPLE,
    "multiInstanceLoopCharacteristics": node_kinds.LOOP_MULTI_INSTANCE,
}


def _data_from(element: ET.Element, display: dict[str, str]) -> dict:
    try:
        data = json.loads(display.get("data", "{}"))
    except ValueError:
        data = {}
    data = data if isinstance(data, dict) else {}
    for tag, marker in _LOOP_OF_TAG.items():
        if element.find(_q(BPMN, tag)) is not None:
            data[node_kinds.LOOP_MARKER] = marker
    if element.get("cancelActivity") == "false":
        data[node_kinds.INTERRUPTING] = False
    return data


async def _point_steps_at_each_other(
    db: AsyncSession, node_ids: dict[str, uuid.UUID]
) -> None:
    """Every "go to" in the file names a step as the file does."""
    for node_id in node_ids.values():
        node = await db.get(Node, node_id)
        if node is None or not any(key in node.data for key in STEP_REFERENCES):
            continue
        data = dict(node.data)
        for key in STEP_REFERENCES:
            target = data.get(key)
            if target is None or target == node_kinds.THE_END:
                continue
            if target in node_ids:
                data[key] = str(node_ids[target])
            else:
                del data[key]
        node.data = data


def _normalize(tag: str, element: ET.Element, report: list[str]):
    """One BPMN flow node into Redworks' curated vocabulary."""
    if tag in SUBTYPE_OF_TASK:
        return node_kinds.ACTIVITY, SUBTYPE_OF_TASK[tag]
    if tag in SUBTYPE_OF_GATEWAY:
        return node_kinds.GATEWAY, SUBTYPE_OF_GATEWAY[tag]
    if tag == "subProcess":
        return node_kinds.ACTIVITY, node_kinds.SUBPROCESS
    if tag == "callActivity":
        report.append(
            f"call activity '{element.get('name') or element.get('id')}' imported "
            "as a subprocess — its call target is not part of this file"
        )
        return node_kinds.ACTIVITY, node_kinds.SUBPROCESS

    if tag in ("startEvent", "endEvent", "boundaryEvent", "intermediateCatchEvent"):
        flavour = _event_flavour(element)
        base = {
            "startEvent": "start",
            "endEvent": "end",
            "boundaryEvent": "boundary",
            "intermediateCatchEvent": "intermediate",
        }[tag]
        subtype = f"{base}_{flavour}" if flavour else (
            f"{base}_normal" if base in ("start", "end") else f"{base}_message"
        )
        if not node_kinds.is_valid(node_kinds.EVENT, subtype):
            fallback = f"{base}_normal" if base in ("start", "end") else f"{base}_message"
            report.append(
                f"a {flavour or 'plain'} {base} event became {fallback.replace('_', ' ')}"
            )
            subtype = fallback
        return node_kinds.EVENT, subtype

    if tag in NORMALIZATIONS:
        report.append(NORMALIZATIONS[tag])
        if tag == "complexGateway":
            return node_kinds.GATEWAY, "exclusive"
        if tag in ("transaction", "adHocSubProcess"):
            return node_kinds.ACTIVITY, node_kinds.SUBPROCESS
        if tag == "manualTask":
            return node_kinds.ACTIVITY, "user"
        if tag == "receiveTask":
            return node_kinds.ACTIVITY, node_kinds.NORMAL
        if tag == "intermediateThrowEvent":
            return node_kinds.EVENT, "intermediate_message"
        return node_kinds.ACTIVITY, node_kinds.NORMAL

    return None, None


def _event_flavour(element: ET.Element) -> str | None:
    for child in element:
        tag = child.tag.split("}", 1)[-1]
        if tag.endswith("EventDefinition"):
            flavour = tag.replace("EventDefinition", "")
            if flavour in EVENT_FLAVOURS:
                return flavour
            return f"unsupported:{flavour}"
    return None


def _read_lanes(process: ET.Element):
    lanes = []
    for lane_set in process.findall(_q(BPMN, "laneSet")):
        for lane in lane_set.findall(_q(BPMN, "lane")):
            refs = [
                ref.text.strip()
                for ref in lane.findall(_q(BPMN, "flowNodeRef"))
                if ref.text
            ]
            lanes.append((lane.get("id") or f"lane-{len(lanes)}", lane.get("name"), refs))
    return lanes


def _read_di(root: ET.Element) -> dict[str, tuple[float, float, float, float]]:
    bounds: dict[str, tuple[float, float, float, float]] = {}
    for shape in root.iter(_q(BPMNDI, "BPMNShape")):
        ref = shape.get("bpmnElement")
        box = shape.find(_q(DC, "Bounds"))
        if ref and box is not None:
            bounds[ref] = (
                float(box.get("x", 0)),
                float(box.get("y", 0)),
                float(box.get("width", 160)),
                float(box.get("height", 64)),
            )
    return bounds


async def _apply_imported_properties(
    db, process_map, result, properties_of: dict, report: list[str]
) -> None:
    from datetime import date

    definitions = {
        definition.key: definition
        for definition in await db.scalars(
            select(PropertyDefinition).where(
                (PropertyDefinition.organization_id.is_(None))
                | (PropertyDefinition.organization_id == process_map.organization_id)
            )
        )
    }
    skipped: set[str] = set()

    for ref, entries in properties_of.items():
        node_id = result.node_ids.get(ref)
        if node_id is None:
            continue
        for key, value, position in sorted(entries, key=lambda entry: entry[2]):
            if key == "__doc__":
                node = await db.get(Node, node_id)
                if node is not None:
                    node.documentation = value
                continue
            definition = definitions.get(key)
            if definition is None:
                skipped.add(key)
                continue
            column: dict = {"value_text": value}
            if definition.value_type in ("number", "duration"):
                try:
                    column = {"value_number": float(value)}
                except ValueError:
                    pass
            elif definition.value_type == "date":
                try:
                    column = {"value_date": date.fromisoformat(value[:10])}
                except ValueError:
                    pass
            db.add(
                ElementPropertyValue(
                    target_kind="node",
                    target_id=node_id,
                    definition_id=definition.id,
                    position=max(0, position),
                    **column,
                )
            )
    for key in sorted(skipped):
        report.append(f"property '{key}' has no definition here and was skipped")
