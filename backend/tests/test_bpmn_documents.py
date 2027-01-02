"""The documents each step touches, in the BPMN export and back again."""
import xml.etree.ElementTree as ET

from app.services.bpmn import BPMNDI, DI, RW, _documents_told
from tests.conftest import requires_db
from tests.test_bpmn_symbols import export, outline, q, step

pytestmark = requires_db


def touching(label: str, *documents: tuple, subtype: str = "normal", **more) -> dict:
    said = [dict(zip(("action", "name", "status"), each)) for each in documents]
    return {**step(label, subtype), **more, "documents": said}


def pages(found) -> list[tuple]:
    """Every page, with the document it is of and the state it is in."""
    return [
        (
            page.get("name"),
            found.name(page.get("dataObjectRef")),
            state.get("name") if (state := page.find(q("dataState"))) is not None else None,
        )
        for page in found.process.iter(q("dataObjectReference"))
    ]


def ends(found, line: str) -> list[tuple[float, float]]:
    edge = next(
        e for e in found.root.iter(f"{{{BPMNDI}}}BPMNEdge") if e.get("bpmnElement") == line
    )
    points = [(float(p.get("x")), float(p.get("y"))) for p in edge.iter(f"{{{DI}}}waypoint")]
    return [points[0], points[-1]]


async def test_a_document_is_one_object_drawn_wherever_it_is_touched(client, process_map):
    await outline(
        client,
        process_map.id,
        touching("Write", ("create", "Brief"), ("use", "Guide")),
        touching("Agree", ("approve", "Brief")),
        touching("Plan", ("use", "Brief", "Signed off")),
    )

    found = await export(client, process_map.id)

    assert pages(found) == [
        ("Brief", "Brief", "Created"),
        ("Guide", "Guide", None),
        ("Brief", "Brief", "Approved"),
        ("Brief", "Brief", "Signed off"),
    ]
    objects = found.process.findall(q("dataObject"))
    assert [each.get("name") for each in objects] == ["Brief", "Guide"]


async def test_arrows_go_in_to_a_step_that_reads_and_out_of_one_that_writes(
    client, process_map
):
    await outline(
        client, process_map.id, touching("Write", ("create", "Brief"), ("use", "Guide"))
    )

    found = await export(client, process_map.id)

    write = found.find("Write")
    reads, makes = write.find(q("dataInputAssociation")), write.find(q("dataOutputAssociation"))
    assert found.name(reads.findtext(q("sourceRef"))) == "Guide"
    assert reads.findtext(q("targetRef")) == write.find(q("property")).get("id")
    assert makes.find(q("sourceRef")) is None
    assert found.name(makes.findtext(q("targetRef"))) == "Brief"
    # The pages are above, so an arrow in ends lower than it starts.
    (_, first), (_, last) = ends(found, reads.get("id"))
    assert first < last
    (_, first), (_, last) = ends(found, makes.get("id"))
    assert first > last


async def test_diamonds_and_circles_are_joined_by_a_plain_association(client, process_map):
    await outline(
        client,
        process_map.id,
        touching("Right?", ("approve", "Brief")),
        touching("Wait", ("use", "Guide"), subtype="wait"),
    )

    found = await export(client, process_map.id)

    joined = {
        (found.name(a.get("sourceRef")), found.name(a.get("targetRef")))
        for a in found.process.findall(q("association"))
        if a.get("associationDirection") == "One"
    }
    assert joined == {("Right?", "Brief"), ("Guide", "Wait")}
    assert found.find("Right?").find(q("dataOutputAssociation")) is None


async def test_the_pages_of_a_step_are_inside_the_process(client, process_map):
    await outline(
        client,
        process_map.id,
        touching("Archive", *(("archive", f"Document {at}") for at in range(10))),
    )

    found = await export(client, process_map.id)

    boxes = {
        shape.get("bpmnElement"): shape[0]
        for shape in found.root.iter(f"{{{BPMNDI}}}BPMNShape")
    }
    pool = found.root.find(f"{q('collaboration')}/{q('participant')}").get("id")
    tops = [
        float(boxes[page.get("id")].get("y"))
        for page in found.process.iter(q("dataObjectReference"))
    ]
    assert len(tops) == 10
    assert min(tops) > float(boxes[pool].get("y"))


async def test_documents_read_back_on_the_steps_they_were_on(client, process_map):
    inside = {**touching("Sign", ("approve", "Form")), "parent_local_id": "Write"}
    await outline(
        client,
        process_map.id,
        touching("Write", ("create", "Brief"), ("use", "Guide", "Current")),
        inside,
        step("Send"),
    )
    content = (await export(client, process_map.id)).content

    read = await client.post(
        "/api/maps/import/bpmn", files={"file": ("m.bpmn", content, "application/xml")}
    )

    assert read.status_code == 201, read.text
    assert not [line for line in read.json()["report"] if "data" in line or "property" in line]
    again = (await client.get(f"/api/maps/{read.json()['map_id']}/discovery")).json()
    steps = again["milestones"][0]["activities"]
    assert [each["label"] for each in steps] == ["Write", "Sign", "Send"]
    assert [
        [(said["action"], said["name"], said["status"]) for said in each["documents"]]
        for each in steps
    ] == [
        [("create", "Brief", None), ("use", "Guide", "Current")],
        [("approve", "Form", None)],
        [],
    ]


def test_a_document_written_by_hand_is_read_only_if_it_makes_sense():
    extension = ET.fromstring(
        f'<e xmlns:rw="{RW}"><rw:document name="Brief" action="use"/>'
        '<rw:document name="Brief" action="eat"/><rw:document action="use"/></e>'
    )

    assert [said.name for said in _documents_told(extension)] == ["Brief"]
