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
import uuid
import xml.etree.ElementTree as ET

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
from app.services import canvas as canvas_service
from app.services import snapshots as snapshots_service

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
    "decision": "businessRuleTask",
    node_kinds.MESSAGE: "sendTask",
}
SUBTYPE_OF_TASK = {value: key for key, value in TASK_OF_SUBTYPE.items()}

#: Steps written as an element that means something else, or nothing so exact,
#: when it is read back. ``rw:display`` carries the subtype so that it survives.
NAMED_IN_EXTENSION = (node_kinds.CHECK, node_kinds.WAIT)

GATEWAY_OF_SUBTYPE = {
    "exclusive": "exclusiveGateway",
    "parallel": "parallelGateway",
    "inclusive": "inclusiveGateway",
}
SUBTYPE_OF_GATEWAY = {value: key for key, value in GATEWAY_OF_SUBTYPE.items()}


def _ncname(raw: uuid.UUID | str) -> str:
    return f"id_{str(raw).replace('-', '')}"


def _q(namespace: str, tag: str) -> str:
    return f"{{{namespace}}}{tag}"


# ------------------------------------------------------------------- export


async def export_bpmn(db: AsyncSession, process_map: ProcessMap) -> bytes:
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
            "id": _ncname(uuid.uuid4()),
            "targetNamespace": "https://redworks.dev/bpmn",
            "exporter": "Redworks",
            "exporterVersion": "1.0",
        },
    )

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
            process, _q(BPMN, "laneSet"), {"id": _ncname(uuid.uuid4())}
        )
        for lane in lanes:
            lane_el = ET.SubElement(
                lane_set,
                _q(BPMN, "lane"),
                {"id": _ncname(lane.id), "name": lane.name},
            )
            for node in nodes:
                if node.swimlane_id == lane.id and node.kind != node_kinds.ANNOTATION:
                    ref = ET.SubElement(lane_el, _q(BPMN, "flowNodeRef"))
                    ref.text = _ncname(node.id)

    values_by_node: dict[uuid.UUID, list] = {}
    for value in values:
        values_by_node.setdefault(value.target_id, []).append(value)

    for node in nodes:
        _export_node(process, node, values_by_node.get(node.id, []), keys)

    for edge in edges:
        flow = ET.SubElement(
            process,
            _q(BPMN, "sequenceFlow"),
            {
                "id": _ncname(edge.id),
                "sourceRef": _ncname(edge.source_node_id),
                "targetRef": _ncname(edge.target_node_id),
            },
        )
        if edge.label:
            flow.set("name", edge.label)

    _export_di(definitions, process_map, nodes, edges)

    out = io.BytesIO()
    ET.ElementTree(definitions).write(out, xml_declaration=True, encoding="UTF-8")
    return out.getvalue()


def _export_node(process, node: Node, values: list, keys: dict) -> None:
    attrs = {"id": _ncname(node.id)}
    if node.label:
        attrs["name"] = node.label

    if node.kind == node_kinds.ANNOTATION:
        annotation = ET.SubElement(process, _q(BPMN, "textAnnotation"), attrs)
        text = ET.SubElement(annotation, _q(BPMN, "text"))
        text.text = node.label or ""
        if node.attached_to_node_id:
            ET.SubElement(
                process,
                _q(BPMN, "association"),
                {
                    "id": _ncname(uuid.uuid4()),
                    "sourceRef": _ncname(node.attached_to_node_id),
                    "targetRef": _ncname(node.id),
                },
            )
        return

    if node.kind == node_kinds.GATEWAY:
        tag = GATEWAY_OF_SUBTYPE.get(node.subtype, "exclusiveGateway")
        element = ET.SubElement(process, _q(BPMN, tag), attrs)
    elif node.kind == node_kinds.EVENT:
        element = _export_event(process, node, attrs)
    elif node.subtype == node_kinds.SUBPROCESS:
        if node.linked_map_id:
            attrs["calledElement"] = _ncname(node.linked_map_id)
            element = ET.SubElement(process, _q(BPMN, "callActivity"), attrs)
        else:
            element = ET.SubElement(process, _q(BPMN, "subProcess"), attrs)
    elif node.subtype == node_kinds.WAIT:
        element = ET.SubElement(process, _q(BPMN, "intermediateCatchEvent"), attrs)
    else:
        tag = TASK_OF_SUBTYPE.get(node.subtype, "task")
        element = ET.SubElement(process, _q(BPMN, tag), attrs)

    if node.documentation:
        doc = ET.SubElement(element, _q(BPMN, "documentation"))
        doc.text = node.documentation

    extension = ET.SubElement(element, _q(BPMN, "extensionElements"))
    display_attrs = {}
    if node.color:
        display_attrs["color"] = node.color
    if node.custom_number:
        display_attrs["number"] = node.custom_number
    if node.milestone_id:
        display_attrs["milestoneRef"] = _ncname(node.milestone_id)
    if node.participant:
        display_attrs["participant"] = node.participant
    if node.parent_node_id:
        display_attrs["parentRef"] = _ncname(node.parent_node_id)
    if node.kind == node_kinds.ACTIVITY and node.subtype in NAMED_IN_EXTENSION:
        display_attrs["step"] = node.subtype
    if display_attrs:
        ET.SubElement(extension, _q(RW, "display"), display_attrs)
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
    if len(extension) == 0:
        element.remove(extension)
    # BPMN wants what triggers an event after its documentation and extensions.
    if node.kind == node_kinds.ACTIVITY and node.subtype == node_kinds.WAIT:
        ET.SubElement(
            element, _q(BPMN, "timerEventDefinition"), {"id": _ncname(uuid.uuid4())}
        )


def _export_event(process, node: Node, attrs: dict):
    subtype = node.subtype
    if node_kinds.is_start(node.kind, subtype):
        element = ET.SubElement(process, _q(BPMN, "startEvent"), attrs)
    elif subtype.startswith("end_"):
        element = ET.SubElement(process, _q(BPMN, "endEvent"), attrs)
    elif subtype.startswith("boundary_"):
        if node.attached_to_node_id:
            attrs["attachedToRef"] = _ncname(node.attached_to_node_id)
        element = ET.SubElement(process, _q(BPMN, "boundaryEvent"), attrs)
    else:
        element = ET.SubElement(process, _q(BPMN, "intermediateCatchEvent"), attrs)

    flavour = subtype.split("_", 1)[-1]
    if flavour == "message":
        ET.SubElement(
            element, _q(BPMN, "messageEventDefinition"), {"id": _ncname(uuid.uuid4())}
        )
    elif flavour == "timer":
        ET.SubElement(
            element, _q(BPMN, "timerEventDefinition"), {"id": _ncname(uuid.uuid4())}
        )
    elif flavour == "error":
        ET.SubElement(
            element, _q(BPMN, "errorEventDefinition"), {"id": _ncname(uuid.uuid4())}
        )
    return element


def _export_di(definitions, process_map: ProcessMap, nodes, edges) -> None:
    """Diagram Interchange: the layout, exactly as the editor stored it."""
    diagram = ET.SubElement(
        definitions, _q(BPMNDI, "BPMNDiagram"), {"id": _ncname(uuid.uuid4())}
    )
    plane = ET.SubElement(
        diagram,
        _q(BPMNDI, "BPMNPlane"),
        {"id": _ncname(uuid.uuid4()), "bpmnElement": _ncname(process_map.id)},
    )

    positions = {node.id: node for node in nodes}
    for node in nodes:
        shape = ET.SubElement(
            plane,
            _q(BPMNDI, "BPMNShape"),
            {"id": _ncname(uuid.uuid4()), "bpmnElement": _ncname(node.id)},
        )
        ET.SubElement(
            shape,
            _q(DC, "Bounds"),
            {
                "x": str(node.position_x),
                "y": str(node.position_y),
                "width": str(node.width or 160),
                "height": str(node.height or 64),
            },
        )

    for edge in edges:
        source = positions.get(edge.source_node_id)
        target = positions.get(edge.target_node_id)
        if source is None or target is None:
            continue
        di_edge = ET.SubElement(
            plane,
            _q(BPMNDI, "BPMNEdge"),
            {"id": _ncname(uuid.uuid4()), "bpmnElement": _ncname(edge.id)},
        )
        for point in (source, target):
            ET.SubElement(
                di_edge,
                _q(DI, "waypoint"),
                {
                    "x": str(point.position_x + (point.width or 160) / 2),
                    "y": str(point.position_y + (point.height or 64) / 2),
                },
            )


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

EVENT_FLAVOURS = {"message", "timer", "error"}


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
    annotations: list[tuple[str, str, ET.Element]] = []
    associations: list[ET.Element] = []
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

    for element in process:
        tag = local_tag(element)
        ref = element.get("id") or f"gen-{uuid.uuid4()}"
        label = element.get("name")

        if tag in ("laneSet", "sequenceFlow", "extensionElements", "documentation"):
            continue
        if tag == "textAnnotation":
            text = element.findtext(_q(BPMN, "text")) or label or ""
            annotations.append((ref, text, element))
            continue
        if tag == "association":
            associations.append(element)
            continue

        extension = element.find(_q(BPMN, "extensionElements"))
        display = (
            extension.find(_q(RW, "display")) if extension is not None else None
        )
        step = display.get("step") if display is not None else None
        if step in NAMED_IN_EXTENSION:
            kind, subtype = node_kinds.ACTIVITY, step
        else:
            kind, subtype = _normalize(tag, element, report)
        if kind is None:
            report.append(f"'{tag}' is not supported and was skipped")
            continue

        x, y, width, height = position_of(ref)
        milestone_ref = display.get("milestoneRef") if display is not None else None
        parent_ref = display.get("parentRef") if display is not None else None

        node = CanvasNode(
            local_id=ref,
            kind=kind,
            subtype=subtype,
            label=label,
            participant=display.get("participant") if display is not None else None,
            custom_number=display.get("number") if display is not None else None,
            color=display.get("color") if display is not None else None,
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
            parent_local_id=parent_ref,
            attached_to_local_id=element.get("attachedToRef"),
        )
        payload_nodes.append(node)

        if extension is not None:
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
    for flow in process.findall(_q(BPMN, "sequenceFlow")):
        source = flow.get("sourceRef")
        target = flow.get("targetRef")
        if source not in known_nodes or target not in known_nodes:
            report.append(
                f"a sequence flow referenced a skipped element and was dropped"
            )
            continue
        payload_edges.append(
            CanvasEdge(
                local_id=flow.get("id") or f"flow-{uuid.uuid4()}",
                source_local_id=source,
                target_local_id=target,
                label=flow.get("name"),
            )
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

    await _apply_imported_properties(
        db, process_map, result, properties_of, report
    )
    await db.flush()
    return ImportedBlueprint(process_map, report)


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
