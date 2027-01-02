"""What the steps of a process map say, written as the BPMN for it."""
import io
import xml.etree.ElementTree as ET

import pytest

from app.services.bpmn import BPMN, BPMNDI, _data_from
from app.services.bpmn_boxes import Box
from app.services.bpmn_lines import route
from tests.conftest import requires_db

pytestmark = requires_db

OFF = {"exception": True}


def q(tag: str) -> str:
    return f"{{{BPMN}}}{tag}"


def step(label: str, subtype: str = "normal", participant: str = "Clerk", **data):
    return {
        "local_id": label,
        "label": label,
        "subtype": subtype,
        "participant": participant,
        "data": data,
    }


async def outline(client, map_id, *steps, **procedure) -> dict:
    version = (await client.get(f"/api/maps/{map_id}/discovery")).json()["version"]
    saved = await client.put(
        f"/api/maps/{map_id}/discovery",
        json={
            "version": version,
            "milestones": [{"name": "Receive", "activities": list(steps)}],
            "procedure": procedure,
        },
    )
    assert saved.status_code == 200, saved.text
    return saved.json()


#: Drawn, though not written straight into a process or a subprocess.
DRAWN_ELSEWHERE = (
    q("lane"),
    q("participant"),
    q("messageFlow"),
    q("dataInputAssociation"),
    q("dataOutputAssociation"),
)


class Exported:
    """A file, read by the names of things rather than their ids."""

    def __init__(self, content: bytes):
        self.content = content
        self.root = ET.fromstring(content)
        self.process = self.root.find(q("process"))
        self.by_id = {
            element.get("id"): element
            for element in self.root.iter()
            if element.get("id") and element.tag.startswith(f"{{{BPMN}}}")
        }

    def name(self, ref: str) -> str:
        element = self.by_id[ref]
        return element.get("name") or element.tag.split("}")[1]

    @property
    def flows(self) -> set[tuple]:
        return {
            (self.name(f.get("sourceRef")), self.name(f.get("targetRef")), f.get("name"))
            for f in self.process.findall(q("sequenceFlow"))
        }

    @property
    def messages(self) -> set[tuple]:
        return {
            (self.name(m.get("sourceRef")), self.name(m.get("targetRef")), m.get("name"))
            for m in self.root.iter(q("messageFlow"))
        }

    def find(self, name: str) -> ET.Element:
        return next(e for e in self.process if e.get("name") == name)

    def defined_by(self, name: str) -> str:
        return self.find(name)[-1].tag.split("}")[1].replace("EventDefinition", "")


async def export(client, map_id) -> Exported:
    response = await client.get(f"/api/maps/{map_id}/export/bpmn")
    assert response.status_code == 200, response.text
    found = Exported(response.content)
    drawn = [s.get("bpmnElement") for s in found.root.iter(f"{{{BPMNDI}}}BPMNShape")]
    drawn += [e.get("bpmnElement") for e in found.root.iter(f"{{{BPMNDI}}}BPMNEdge")]
    assert len(drawn) == len(set(drawn))
    shown = {
        ref
        for ref, element in found.by_id.items()
        if element in [
            part
            for holder in (found.process, *found.process.iter(q("subProcess")))
            for part in holder
        ]
        or element.tag in DRAWN_ELSEWHERE
    } - {"lanes"}
    # A document is drawn by its pages, and data kept in a step not at all.
    shown -= {
        ref
        for ref, element in found.by_id.items()
        if element.tag in (q("dataObject"), q("property"))
    }
    assert shown == set(drawn), "everything is drawn, and nothing that is not there"
    return found


async def test_a_decision_is_a_diamond_however_it_was_said(client, process_map):
    await outline(client, process_map.id, step("Right?"), step("Sort it", "decision"))

    found = await export(client, process_map.id)

    for name in ("Right?", "Sort it"):
        assert found.find(name).tag == q("exclusiveGateway")
    assert found.process.find(q("businessRuleTask")) is None


async def test_an_optional_step_has_a_diamond_and_a_way_past(client, process_map):
    await outline(
        client,
        process_map.id,
        step("Draft"),
        step("Ask the director", optional=True, needed_when="Over £50,000"),
        step("Tell legal", optional=True),
        step("Send"),
    )

    found = await export(client, process_map.id)

    assert found.flows == {
        ("Start", "Draft", None),
        ("Draft", "Over £50,000?", None),
        ("Over £50,000?", "Ask the director", "Yes"),
        ("Over £50,000?", "Needed?", "No"),
        ("Ask the director", "Needed?", None),
        ("Needed?", "Tell legal", "Yes"),
        ("Needed?", "Send", "No"),
        ("Tell legal", "Send", None),
        ("Send", "End", None),
    }


@pytest.mark.parametrize(
    ("no_to", "on", "aside"), [(None, "Yes", "No"), ("Pay", "No", "Yes")]
)
async def test_both_ways_out_of_a_decision_say_which_they_are(
    client, process_map, no_to, on, aside
):
    asked = step("Any problem?", **({"no_to": no_to} if no_to else {}))
    await outline(client, process_map.id, asked, step("Fix", **OFF), step("Pay"))

    found = await export(client, process_map.id)

    assert {("Any problem?", "Pay", on), ("Any problem?", "Fix", aside)} <= found.flows


async def test_steps_at_the_same_time_part_and_meet_again(client, process_map):
    await outline(
        client,
        process_map.id,
        step("Log"),
        step("Match"),
        step("Check", with_previous=True),
        step("Fix", **OFF),
        step("Pay"),
    )

    found = await export(client, process_map.id)

    assert len(found.process.findall(q("parallelGateway"))) == 2
    between = {
        ("Log", "parallelGateway", None),
        ("parallelGateway", "Match", None),
        ("parallelGateway", "Check", None),
        ("Match", "parallelGateway", None),
        ("parallelGateway", "Pay", None),
        # Checked or mended, it is waited for once.
        ("Check", "exclusiveGateway", None),
        ("If it fails", "Fix", None),
        ("Fix", "exclusiveGateway", None),
        ("exclusiveGateway", "parallelGateway", None),
    }
    assert found.flows - {f for f in found.flows if "Start" in f or "End" in f} == between


async def test_a_way_back_to_steps_at_the_same_time_is_not_waited_for(
    client, process_map
):
    await outline(
        client,
        process_map.id,
        step("Log"),
        step("Match"),
        step("Check", with_previous=True, optional=True),
        step("Right?"),
        step("Fix", **OFF, then_to="Match"),
    )

    found = await export(client, process_map.id)

    assert {
        ("Log", "exclusiveGateway", None),
        ("Fix", "exclusiveGateway", None),
        ("parallelGateway", "Needed?", None),
        ("Needed?", "exclusiveGateway", "No"),
        ("Check", "exclusiveGateway", None),
        ("parallelGateway", "Right?", None),
    } <= found.flows
    for gateway in found.process.iter(q("parallelGateway")):
        assert len(gateway.findall(q("incoming"))) in (1, 2)
        assert 1 in (
            len(gateway.findall(q("incoming"))),
            len(gateway.findall(q("outgoing"))),
        )


@pytest.mark.parametrize(
    ("data", "name", "definition", "stops"),
    [
        ({}, "If it fails", "error", "true"),
        ({"trigger": "late", "trigger_detail": "3 days"}, "After 3 days", "timer", "true"),
        ({"trigger": "message"}, "If a message arrives", "message", "true"),
        ({"trigger": "late", "carries_on": True}, "If it takes too long", "timer", "false"),
        # A step that failed has stopped, whatever is ticked.
        ({"trigger": "fails", "carries_on": True}, "If it fails", "error", "true"),
    ],
)
async def test_an_exception_leaves_by_the_edge_of_the_step(
    client, process_map, data, name, definition, stops
):
    await outline(
        client, process_map.id, step("Approve"), step("Chase", **OFF, **data), step("Pay")
    )

    found = await export(client, process_map.id)

    edge = found.process.find(q("boundaryEvent"))
    assert found.name(edge.get("attachedToRef")) == "Approve"
    assert edge.get("name") == name
    assert found.defined_by(name) == definition
    assert edge.get("cancelActivity") == stops
    assert (name, "Chase", None) in found.flows
    assert ("Approve", "Chase", None) not in found.flows
    comes_back = ("Chase", "Pay", None) in found.flows
    assert comes_back == (stops == "true")
    assert (("Chase", "End", None) in found.flows) != comes_back


async def test_waiting_too_long_is_whichever_comes_first(client, process_map):
    await outline(
        client,
        process_map.id,
        step("Order"),
        step("Goods", "wait", waits_for="message", external_participant="Supplier"),
        step("Chase", **OFF, trigger_detail="5 days"),
    )

    found = await export(client, process_map.id)

    assert found.defined_by("Goods") == "message"
    assert found.defined_by("After 5 days") == "timer"
    assert {
        ("Order", "eventBasedGateway", None),
        ("eventBasedGateway", "Goods", None),
        ("eventBasedGateway", "After 5 days", None),
        ("After 5 days", "Chase", None),
    } <= found.flows
    assert found.messages == {("Supplier", "Goods", None)}


async def test_repeats_start_and_people_outside(client, process_map):
    await outline(
        client,
        process_map.id,
        step("Match", loop="multi_instance"),
        step("Chase", loop="simple"),
        step("Advise", "message", external_participant="supplier "),
        start_kind="message",
        start_name="Invoice arrives",
        start_party="Supplier",
        end_name="Paid",
    )

    found = await export(client, process_map.id)

    assert found.find("Match")[-1].tag == q("multiInstanceLoopCharacteristics")
    assert found.find("Chase")[-1].tag == q("standardLoopCharacteristics")
    assert found.defined_by("Invoice arrives") == "message"
    assert found.find("Paid").tag == q("endEvent")
    # One supplier, however it was typed.
    assert found.messages == {
        ("Supplier", "Invoice arrives", None),
        ("Advise", "Supplier", None),
    }


async def test_a_process_started_by_the_clock(client, process_map):
    await outline(client, process_map.id, step("Run"), start_kind="timer", start_name="Monthly")

    found = await export(client, process_map.id)

    assert found.defined_by("Monthly") == "timer"
    assert found.messages == set()


async def test_links_to_other_processes_are_pools(client, process_map):
    others = [
        (await client.post("/api/maps", json={"name": name})).json()["id"]
        for name in ("Ordering", "Payment run", "Month end")
    ]
    await outline(client, process_map.id, step("Match"))
    for side, other, what in zip(("in", "out", "out"), others, ("Invoices", "Approvals", None)):
        linked = await client.post(
            f"/api/maps/{process_map.id}/links",
            json={"direction": side, "other_map_id": other, "what": what},
        )
        assert linked.status_code == 201, linked.text

    found = await export(client, process_map.id)

    assert found.messages == {
        ("Ordering", "Start", "Invoices"),
        ("End", "Payment run", "Approvals"),
        ("End", "Month end", None),
    }
    assert found.defined_by("Start") == found.defined_by("End") == "message"


async def test_it_reads_back_as_the_map_it_was(client, process_map):
    steps = [
        step("Log"),
        step("Match", loop="multi_instance", repeats_for="line"),
        step("Check", "check", with_previous=True),
        step("Right?", no_to="Fix"),
        step("Fix", **OFF, then_to="Match"),
        step("Approve", optional=True, needed_when="Over £10,000"),
        step("Chase", **OFF, trigger="late", carries_on=True),
        step("Goods", "wait", waits_for="message"),
    ]
    await outline(client, process_map.id, *steps, start_kind="timer", start_name="Monthly")
    before = (await client.get(f"/api/maps/{process_map.id}/discovery")).json()
    found = await export(client, process_map.id)

    imported = await client.post(
        "/api/maps/import/bpmn",
        files={"file": ("x.bpmn", io.BytesIO(found.content), "application/xml")},
    )
    assert imported.status_code == 201, imported.text
    map_id = imported.json()["map_id"]
    after = (await client.get(f"/api/maps/{map_id}/discovery")).json()

    def told(outline_read: dict) -> list:
        listed = outline_read["milestones"][0]["activities"]
        names = {entry["id"]: entry["label"] for entry in listed}
        return [
            (
                entry["label"],
                entry["subtype"],
                {
                    key: names.get(value, value) if isinstance(value, str) else value
                    for key, value in entry["data"].items()
                },
            )
            for entry in listed
        ]

    assert told(after) == told(before)
    assert after["hand_drawn"] is False

    def lines(canvas: dict) -> set:
        names = {n["id"]: n["label"] for n in canvas["nodes"]}
        return {
            (names[e["source_node_id"]], names[e["target_node_id"]], e["label"], e["edge_type"])
            for e in canvas["edges"]
        }

    def places(canvas: dict) -> dict:
        return {n["label"]: (n["position_x"], n["position_y"]) for n in canvas["nodes"]}

    original = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    copy = (await client.get(f"/api/maps/{map_id}/canvas")).json()
    assert lines(copy) == lines(original)
    assert places(copy) == places(original)


async def test_lines_drawn_by_hand_are_left_as_they_were_drawn(client, process_map):
    """Steps said to run together, whose lines somebody has since changed."""
    await outline(client, process_map.id, step("A"), step("B", with_previous=True))
    await export(client, process_map.id)  # which draws the diagram
    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    ids = {n["label"]: n["id"] for n in canvas["nodes"]}
    line = next(
        e for e in canvas["edges"]
        if (e["source_node_id"], e["target_node_id"]) == (ids["A"], ids["B"])
    )
    assert (await client.delete(f"/api/maps/{process_map.id}/edges/{line['id']}")).is_success

    found = await export(client, process_map.id)

    assert found.process.find(q("parallelGateway")) is None


async def test_steps_inside_a_step_are_inside_it_in_the_file(client, process_map):
    pack = {**step("Pack", "user"), "children": [step("Wrap"), step("Label")]}
    await outline(client, process_map.id, pack, step("Ship"))

    found = await export(client, process_map.id)

    inside = found.find("Pack")
    assert inside.tag == q("subProcess")
    assert [t.get("name") for t in inside.findall(q("task"))] == ["Wrap", "Label"]
    assert len(inside.findall(q("sequenceFlow"))) == 1
    imported = await client.post(
        "/api/maps/import/bpmn",
        files={"file": ("x.bpmn", io.BytesIO(found.content), "application/xml")},
    )
    after = await client.get(f"/api/maps/{imported.json()['map_id']}/discovery")
    first, second = after.json()["milestones"][0]["activities"]
    assert (first["label"], first["subtype"]) == ("Pack", "user")
    assert [child["label"] for child in first["children"]] == ["Wrap", "Label"]
    assert second["label"] == "Ship"


def test_a_file_edited_by_hand_cannot_break_the_data_it_carries():
    element = ET.Element(q("task"))
    assert _data_from(element, {"data": "not json"}) == {}
    assert _data_from(element, {"data": "[1]"}) == {}


@pytest.mark.parametrize(
    ("source", "target", "how", "expected"),
    [
        ((0, 0), (200, 0), {}, [(100, 30), (200, 30)]),
        ((0, 0), (200, 100), {}, [(100, 30), (188, 30), (188, 130), (200, 130)]),
        ((0, 0), (0, 100), {}, [(50, 60), (50, 100)]),
        ((0, 100), (20, 0), {}, [(50, 100), (50, 60)]),
        (
            (200, 0),
            (0, 0),
            {},
            [(250, 60), (250, 72), (-12, 72), (-12, 30), (0, 30)],
        ),
        ((0, 0), (200, 100), {"leaves_below": True}, [(50, 60), (50, 130), (200, 130)]),
        ((0, 0), (200, 100), {"turns_off": True}, [(50, 60), (50, 130), (200, 130)]),
        # Something in the way: round under it.
        (
            (0, 0),
            (300, 0),
            {"around": [Box(150, 0, 100, 60)]},
            [(50, 60), (50, 72), (288, 72), (288, 30), (300, 30)],
        ),
    ],
)
def test_lines_run_from_edge_to_edge(source, target, how, expected):
    assert route(*(Box(*at, 100, 60) for at in (source, target)), **how) == expected
