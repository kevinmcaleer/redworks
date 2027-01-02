"""BPMN 2.0 interchange: the round trip, and the normalizing import.

The round-trip suite is the deliverable: export a real blueprint, import the
file as a new one, and everything that matters — elements, lanes, milestones,
properties, positions — must survive.
"""
import io
import xml.etree.ElementTree as ET

from app.services.bpmn import BPMN, BPMNDI, RW
from tests.conftest import requires_db

pytestmark = requires_db


def q(namespace: str, tag: str) -> str:
    return f"{{{namespace}}}{tag}"


async def build_blueprint(client, map_id) -> dict:
    """Twenty elements: events, tasks of several types, a gateway, lanes,
    milestones, colours, properties — the whole vocabulary in one map."""
    nodes = [
        {"local_id": "start", "kind": "event", "subtype": "start_normal",
         "position_x": 0, "position_y": 40},
        {"local_id": "end", "kind": "event", "subtype": "end_normal",
         "position_x": 2000, "position_y": 40},
        {"local_id": "gw", "kind": "gateway", "subtype": "exclusive",
         "label": "In stock?", "position_x": 400, "position_y": 40},
        {"local_id": "note", "kind": "annotation", "subtype": "text",
         "label": "Watch this step", "position_x": 150, "position_y": 200,
         "attached_to_local_id": "a0"},
    ]
    for index in range(16):
        subtype = ["normal", "user", "service", "robot"][index % 4]
        nodes.append(
            {
                "local_id": f"a{index}",
                "kind": "activity",
                "subtype": subtype,
                "label": f"Step {index + 1}",
                "participant": "Warehouse" if index % 2 == 0 else "Finance",
                "color": "#fecaca" if index == 0 else None,
                "position_x": 150 * (index + 1),
                "position_y": 40,
                "swimlane_local_id": "lane-wh" if index % 2 == 0 else "lane-fin",
                "milestone_local_id": "m1" if index < 8 else "m2",
            }
        )
    edges = [
        {"local_id": "e-start", "source_local_id": "start", "target_local_id": "a0"},
        {"local_id": "e-gw", "source_local_id": "a0", "target_local_id": "gw"},
        {"local_id": "e-gw-yes", "source_local_id": "gw", "target_local_id": "a1",
         "label": "yes"},
    ] + [
        {"local_id": f"e{index}", "source_local_id": f"a{index}",
         "target_local_id": f"a{index + 1}"}
        for index in range(1, 15)
    ] + [
        {"local_id": "e-end", "source_local_id": "a15", "target_local_id": "end"},
    ]
    save = await client.put(
        f"/api/maps/{map_id}/canvas",
        json={
            "version": (await client.get(f"/api/maps/{map_id}")).json()["version"],
            "swimlanes": [
                {"local_id": "lane-wh", "name": "Warehouse"},
                {"local_id": "lane-fin", "name": "Finance"},
            ],
            "milestones": [
                {"local_id": "m1", "name": "Ordering", "color": "#bbf7d0"},
                {"local_id": "m2", "name": "Fulfilment"},
            ],
            "nodes": nodes,
            "edges": edges,
        },
    )
    assert save.status_code == 200, save.text
    ids = save.json()["node_ids"]

    await client.put(
        f"/api/maps/{map_id}/details/node/{ids['a0']}",
        json={
            "properties": {"cost": 250, "systems": ["SAP", "Salesforce"]},
            "documentation": "Walk to aisle four.",
        },
    )
    return ids


# ------------------------------------------------------------------- export


async def test_the_export_is_structural_bpmn_with_di_and_extensions(
    client, process_map
):
    await build_blueprint(client, process_map.id)

    response = await client.get(f"/api/maps/{process_map.id}/export/bpmn")

    assert response.status_code == 200
    root = ET.fromstring(response.content)
    assert root.tag == q(BPMN, "definitions")

    process = root.find(q(BPMN, "process"))
    assert process is not None
    assert process.get("isExecutable") == "false"

    # The vocabulary mapping, spot-checked across kinds.
    assert process.find(q(BPMN, "startEvent")) is not None
    assert process.find(q(BPMN, "endEvent")) is not None
    assert process.find(q(BPMN, "exclusiveGateway")) is not None
    assert process.find(q(BPMN, "userTask")) is not None
    assert process.find(q(BPMN, "scriptTask")) is not None
    assert process.find(q(BPMN, "textAnnotation")) is not None
    assert process.find(q(BPMN, "association")) is not None

    lanes = process.findall(f"{q(BPMN, 'laneSet')}/{q(BPMN, 'lane')}")
    assert {lane.get("name") for lane in lanes} == {"Warehouse", "Finance"}
    assert all(lane.findall(q(BPMN, "flowNodeRef")) for lane in lanes)

    milestones = process.findall(
        f"{q(BPMN, 'extensionElements')}/{q(RW, 'milestone')}"
    )
    assert {entry.get("name") for entry in milestones} == {"Ordering", "Fulfilment"}

    properties = root.findall(f".//{q(RW, 'property')}")
    assert {prop.get("key") for prop in properties} >= {"cost", "systems"}

    shapes = root.findall(f".//{q(BPMNDI, 'BPMNShape')}")
    assert len(shapes) == 23  # every element, the pool and its two lanes
    edges_di = root.findall(f".//{q(BPMNDI, 'BPMNEdge')}")
    assert len(edges_di) == 19  # every flow, and the line to the note


# --------------------------------------------------------------- round trip


async def test_the_round_trip_survives(client, process_map):
    """Export then reimport: elements, lanes, milestones, properties, positions."""
    await build_blueprint(client, process_map.id)
    exported = (await client.get(f"/api/maps/{process_map.id}/export/bpmn")).content

    response = await client.post(
        "/api/maps/import/bpmn",
        files={"file": ("test.bpmn", io.BytesIO(exported), "application/xml")},
    )
    assert response.status_code == 201, response.text
    imported = response.json()

    original = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    copy = (await client.get(f"/api/maps/{imported['map_id']}/canvas")).json()

    def summary(canvas):
        return sorted(
            (node["kind"], node["subtype"], node["label"] or "", node["participant"] or "")
            for node in canvas["nodes"]
        )

    assert summary(copy) == summary(original)
    assert {lane["name"] for lane in copy["swimlanes"]} == {"Warehouse", "Finance"}
    assert {m["name"] for m in copy["milestones"]} == {"Ordering", "Fulfilment"}
    assert len(copy["edges"]) == len(original["edges"])

    # Positions survive through DI.
    original_positions = {
        node["label"]: (node["position_x"], node["position_y"])
        for node in original["nodes"]
        if node["label"]
    }
    for node in copy["nodes"]:
        if node["label"] in original_positions:
            expected = original_positions[node["label"]]
            assert abs(node["position_x"] - expected[0]) < 1
            assert abs(node["position_y"] - expected[1]) < 1

    # Colour and properties survive through the extension.
    coloured = next(node for node in copy["nodes"] if node["label"] == "Step 1")
    assert coloured["color"] == "#fecaca"
    details = (
        await client.get(
            f"/api/maps/{imported['map_id']}/details/node/{coloured['id']}"
        )
    ).json()
    assert details["properties"]["cost"] == 250
    assert details["properties"]["systems"] == ["SAP", "Salesforce"]
    assert details["documentation"] == "Walk to aisle four."


async def test_steps_of_the_process_map_export_as_bpmn_and_come_back(
    client, process_map
):
    """A wait is BPMN's timer event. A check has no symbol, so it is a task."""
    kinds = ["check", "wait", "message"]
    saved = await client.put(
        f"/api/maps/{process_map.id}/discovery",
        json={
            "version": process_map.version,
            "milestones": [
                {
                    "name": "Receive",
                    "activities": [
                        {"label": kind, "subtype": kind} for kind in kinds
                    ],
                }
            ],
        },
    )
    assert saved.status_code == 200, saved.text

    exported = (await client.get(f"/api/maps/{process_map.id}/export/bpmn")).content

    process = ET.fromstring(exported).find(q(BPMN, "process"))
    assert process.find(q(BPMN, "task")).get("name") == "check"
    assert process.find(q(BPMN, "sendTask")).get("name") == "message"
    timer = process.find(q(BPMN, "intermediateCatchEvent"))
    assert timer.get("name") == "wait"
    assert timer[-1].tag == q(BPMN, "timerEventDefinition")

    imported = await client.post(
        "/api/maps/import/bpmn",
        files={"file": ("steps.bpmn", io.BytesIO(exported), "application/xml")},
    )
    outline = (
        await client.get(f"/api/maps/{imported.json()['map_id']}/discovery")
    ).json()
    steps = [step for phase in outline["milestones"] for step in phase["activities"]]
    assert {step["label"]: step["subtype"] for step in steps} == dict(zip(kinds, kinds))


# ---------------------------------------------------- normalization import


THIRD_PARTY = f"""<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="{BPMN}" id="defs1"
    targetNamespace="http://example.com/other-tool">
  <bpmn:process id="proc1" name="Claims handling" isExecutable="true">
    <bpmn:startEvent id="s1" name="Claim received">
      <bpmn:signalEventDefinition id="sig1"/>
    </bpmn:startEvent>
    <bpmn:eventBasedGateway id="evgw1" name="Wait for reply"/>
    <bpmn:dataObjectReference id="do1" name="Claim form"/>
    <bpmn:manualTask id="mt1" name="Stamp the form"/>
    <bpmn:sendTask id="st1" name="Send the letter"/>
    <bpmn:task id="t1" name="Review claim"/>
    <bpmn:intermediateThrowEvent id="it1" name="Escalate"/>
    <bpmn:endEvent id="e1" name="Done"/>
    <bpmn:sequenceFlow id="f1" sourceRef="s1" targetRef="evgw1"/>
    <bpmn:sequenceFlow id="f2" sourceRef="evgw1" targetRef="t1"/>
    <bpmn:sequenceFlow id="f3" sourceRef="t1" targetRef="e1"/>
  </bpmn:process>
</bpmn:definitions>
"""


async def test_a_third_party_file_imports_with_a_full_report(client):
    response = await client.post(
        "/api/maps/import/bpmn",
        files={"file": ("claims.bpmn", io.BytesIO(THIRD_PARTY.encode()), "application/xml")},
    )

    assert response.status_code == 201, response.text
    imported = response.json()
    assert imported["name"] == "Claims handling"

    report = "\n".join(imported["report"])
    assert "event gateway became a normal activity" in report
    assert "data object became a normal activity" in report
    assert "manual task became a user task" in report
    assert "throw event became an intermediate message event" in report
    assert "signal" in report  # the exotic start flavour, normalised
    assert "no lanes" in report
    assert "no milestones" in report
    assert "grid positions" in report

    canvas = (await client.get(f"/api/maps/{imported['map_id']}/canvas")).json()
    kinds = {
        node["label"]: (node["kind"], node["subtype"]) for node in canvas["nodes"]
    }
    assert kinds["Wait for reply"] == ("activity", "normal")
    assert kinds["Claim form"] == ("activity", "normal")
    assert kinds["Stamp the form"] == ("activity", "user")
    assert kinds["Send the letter"] == ("activity", "message")
    assert kinds["Claim received"] == ("event", "start_normal")
    assert {lane["name"] for lane in canvas["swimlanes"]} == {"Unassigned"}
    assert {m["name"] for m in canvas["milestones"]} == {"Imported"}


async def test_garbage_is_refused_not_half_imported(client):
    response = await client.post(
        "/api/maps/import/bpmn",
        files={"file": ("bad.bpmn", io.BytesIO(b"<not-bpmn/>"), "application/xml")},
    )

    assert response.status_code == 422
    assert "No BPMN process" in response.json()["detail"]

    unparseable = await client.post(
        "/api/maps/import/bpmn",
        files={"file": ("bad.xml", io.BytesIO(b"not xml at all <"), "application/xml")},
    )
    assert unparseable.status_code == 422


async def test_a_viewer_cannot_import(client, db_session):
    from app.models import roles
    from tests.conftest import authenticate, make_user

    viewer = await make_user(
        db_session, email="viewer@example.com", role=roles.VIEWER, is_admin=False
    )
    await authenticate(client, db_session, viewer)

    response = await client.post(
        "/api/maps/import/bpmn",
        files={"file": ("x.bpmn", io.BytesIO(THIRD_PARTY.encode()), "application/xml")},
    )

    assert response.status_code == 403
