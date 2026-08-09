"""The Documentation view: the blueprint read as an ordered document.

The order under test is activity-number order — the flow walk the numbers come
from — because that is the promise of the view: read it top to bottom and you
have read the process in the order it happens.
"""
import uuid

from app.models import Edge, Milestone, Node, node_kinds, properties
from app.services import properties as properties_service
from tests.conftest import SYSTEM_ORG_ID, requires_db

pytestmark = requires_db


def _node(map_id, kind, subtype, label, **extra) -> Node:
    return Node(
        id=uuid.uuid4(),
        map_id=map_id,
        kind=kind,
        subtype=subtype,
        label=label,
        position_x=0,
        position_y=0,
        **extra,
    )


async def _flowing_map(db_session, process_map):
    """Start → Pick → Pack → Ship, with milestones, a note and a subprocess.

    Created in an order that is *not* the flow order, so a view that merely
    echoed creation order would fail these tests.
    """
    ordering = Milestone(
        id=uuid.uuid4(), map_id=process_map.id, name="Ordering", order_index=0
    )
    fulfilment = Milestone(
        id=uuid.uuid4(), map_id=process_map.id, name="Fulfilment", order_index=1
    )
    db_session.add_all([ordering, fulfilment])
    await db_session.flush()

    ship = _node(
        process_map.id, node_kinds.ACTIVITY, node_kinds.NORMAL, "Ship it",
        milestone_id=fulfilment.id, participant="Warehouse",
    )
    pick = _node(
        process_map.id, node_kinds.ACTIVITY, node_kinds.NORMAL, "Pick stock",
        milestone_id=ordering.id,
    )
    pack = _node(
        process_map.id, node_kinds.ACTIVITY, node_kinds.SUBPROCESS, "Pack order",
        milestone_id=fulfilment.id,
    )
    step = _node(
        process_map.id, node_kinds.ACTIVITY, node_kinds.NORMAL, "Fold the box",
        milestone_id=fulfilment.id,
    )
    start = _node(process_map.id, node_kinds.EVENT, node_kinds.START_NORMAL, None)
    note = _node(process_map.id, node_kinds.ANNOTATION, node_kinds.TEXT, "Fragile!")
    loose = _node(
        process_map.id, node_kinds.ACTIVITY, node_kinds.NORMAL, "Audit sometimes"
    )

    db_session.add_all([ship, pick, pack, step, start, note, loose])
    await db_session.flush()

    step.parent_node_id = pack.id
    note.attached_to_node_id = ship.id
    db_session.add_all(
        [
            Edge(id=uuid.uuid4(), map_id=process_map.id,
                 source_node_id=start.id, target_node_id=pick.id),
            Edge(id=uuid.uuid4(), map_id=process_map.id,
                 source_node_id=pick.id, target_node_id=pack.id),
            Edge(id=uuid.uuid4(), map_id=process_map.id,
                 source_node_id=pack.id, target_node_id=ship.id),
        ]
    )
    await db_session.flush()

    return {"pick": pick, "pack": pack, "ship": ship, "step": step, "loose": loose}


async def _document(client, process_map) -> dict:
    response = await client.get(f"/api/maps/{process_map.id}/documentation")
    assert response.status_code == 200, response.text
    return response.json()


async def test_milestones_come_in_order_with_their_activities_in_flow_order(
    client, db_session, process_map
):
    await _flowing_map(db_session, process_map)

    document = await _document(client, process_map)

    assert [m["name"] for m in document["milestones"]] == ["Ordering", "Fulfilment"]
    fulfilment = document["milestones"][1]
    assert [a["label"] for a in fulfilment["activities"]] == ["Pack order", "Ship it"]


async def test_activities_carry_their_numbers(client, db_session, process_map):
    nodes = await _flowing_map(db_session, process_map)

    document = await _document(client, process_map)

    by_label = {
        activity["label"]: activity
        for milestone in document["milestones"]
        for activity in milestone["activities"]
    }
    assert by_label["Pick stock"]["number"] == "1"
    assert by_label["Pack order"]["number"] == "2"
    assert by_label["Ship it"]["number"] == "3"


async def test_a_custom_number_is_the_one_shown(client, db_session, process_map):
    nodes = await _flowing_map(db_session, process_map)
    nodes["ship"].custom_number = "3a"
    await db_session.flush()

    document = await _document(client, process_map)

    fulfilment = document["milestones"][1]
    ship = next(a for a in fulfilment["activities"] if a["label"] == "Ship it")
    assert ship["number"] == "3a"


async def test_subprocess_steps_nest_under_their_parent(
    client, db_session, process_map
):
    await _flowing_map(db_session, process_map)

    document = await _document(client, process_map)

    pack = next(
        a for a in document["milestones"][1]["activities"] if a["label"] == "Pack order"
    )
    assert [child["label"] for child in pack["children"]] == ["Fold the box"]


async def test_docked_notes_appear_with_their_activity(
    client, db_session, process_map
):
    await _flowing_map(db_session, process_map)

    document = await _document(client, process_map)

    ship = next(
        a for a in document["milestones"][1]["activities"] if a["label"] == "Ship it"
    )
    assert ship["annotations"] == ["Fragile!"]


async def test_an_activity_outside_every_milestone_is_still_in_the_document(
    client, db_session, process_map
):
    """Unreachable, unassigned work is still work; losing it would lie."""
    await _flowing_map(db_session, process_map)

    document = await _document(client, process_map)

    assert [a["label"] for a in document["unassigned"]] == ["Audit sometimes"]


async def test_details_ride_inline(client, db_session, process_map):
    nodes = await _flowing_map(db_session, process_map)
    await properties_service.write(
        db_session,
        properties.NODE,
        nodes["pick"].id,
        {properties.WORK_TIME: 10, properties.WAIT_TIME: 20, properties.SYSTEMS: ["SAP"]},
        SYSTEM_ORG_ID,
    )
    nodes["pick"].documentation = "Walk to aisle four."
    await db_session.flush()

    document = await _document(client, process_map)

    pick = next(
        a for a in document["milestones"][0]["activities"] if a["label"] == "Pick stock"
    )
    assert pick["properties"][properties.SYSTEMS] == ["SAP"]
    assert pick["cycle_time"] == 30
    assert pick["documentation"] == "Walk to aisle four."


async def test_the_participant_is_the_one_the_lane_shows(
    client, db_session, process_map
):
    await _flowing_map(db_session, process_map)

    document = await _document(client, process_map)

    ship = next(
        a for a in document["milestones"][1]["activities"] if a["label"] == "Ship it"
    )
    assert ship["participant"] == "Warehouse"


async def test_the_process_itself_heads_the_document(client, db_session, process_map):
    await properties_service.write(
        db_session,
        properties.MAP,
        process_map.id,
        {properties.BUSINESS_OWNERS: ["COO"]},
        SYSTEM_ORG_ID,
    )

    document = await _document(client, process_map)

    assert document["name"] == "Test Map"
    assert document["properties"][properties.BUSINESS_OWNERS] == ["COO"]


async def test_problems_are_grouped_with_their_element(
    client, db_session, process_map
):
    nodes = await _flowing_map(db_session, process_map)
    added = await client.post(
        f"/api/maps/{process_map.id}/details/node/{nodes['pick'].id}/problems",
        json={"title": "Stock counts drift", "severity": "high"},
    )
    assert added.status_code == 201

    document = await _document(client, process_map)

    pick = next(
        a for a in document["milestones"][0]["activities"] if a["label"] == "Pick stock"
    )
    assert [p["title"] for p in pick["problems"]] == ["Stock counts drift"]


async def test_an_unlabelled_activity_still_reads_as_something(
    client, db_session, process_map
):
    db_session.add(
        _node(process_map.id, node_kinds.ACTIVITY, node_kinds.NORMAL, None)
    )
    await db_session.flush()

    document = await _document(client, process_map)

    assert [a["label"] for a in document["unassigned"]] == ["Untitled activity"]
