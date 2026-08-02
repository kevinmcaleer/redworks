"""Hierarchy over HTTP: folding work into a level, and calling another process.

The unit tests in ``test_hierarchy.py`` cover which selections are allowed.
These cover what actually happens to the rows — and the one behaviour the issue
asks for by name: deleting a linked process must not crash the map that called
it.
"""
import uuid

from app.models import Edge, Node, ProcessMap, node_kinds
from app.api.deps import SYSTEM_ORG_ID, SYSTEM_USER_ID
from tests.conftest import requires_db

pytestmark = requires_db


async def _chain(db_session, map_id, count=4):
    """A straight run of activities on a map, each pointing at the next."""
    nodes = [
        Node(
            id=uuid.uuid4(),
            map_id=map_id,
            kind=node_kinds.ACTIVITY,
            subtype=node_kinds.NORMAL,
            label=f"Step {i}",
            order_index=i,
            position_x=i * 200,
            position_y=0,
        )
        for i in range(count)
    ]
    for row in nodes:
        db_session.add(row)
    await db_session.flush()

    edges = [
        Edge(
            id=uuid.uuid4(),
            map_id=map_id,
            source_node_id=a.id,
            target_node_id=b.id,
        )
        for a, b in zip(nodes, nodes[1:])
    ]
    for row in edges:
        db_session.add(row)
    await db_session.flush()
    return nodes, edges


async def test_converting_a_contiguous_run_folds_it_into_one_step(
    client, db_session, process_map
):
    nodes, _ = await _chain(db_session, process_map.id)

    response = await client.post(
        f"/api/maps/{process_map.id}/subprocess",
        json={"node_ids": [str(nodes[1].id), str(nodes[2].id)]},
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["subtype"] == node_kinds.SUBPROCESS
    assert body["label"] == "Step 1", "named after the work it contains"

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    inside = [n for n in canvas["nodes"] if n["parent_node_id"] == body["id"]]
    assert {n["label"] for n in inside} == {"Step 1", "Step 2"}


async def test_the_flow_around_it_moves_onto_the_subprocess(
    client, db_session, process_map
):
    """The parent level should read as one step where it read as several."""
    nodes, _ = await _chain(db_session, process_map.id)

    created = await client.post(
        f"/api/maps/{process_map.id}/subprocess",
        json={"node_ids": [str(nodes[1].id), str(nodes[2].id)]},
    )
    sub_id = created.json()["id"]

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    by_id = {n["id"]: n["label"] for n in canvas["nodes"]}
    pairs = {
        (by_id[e["source_node_id"]], by_id[e["target_node_id"]])
        for e in canvas["edges"]
    }
    assert ("Step 0", by_id[sub_id]) in pairs
    assert (by_id[sub_id], "Step 3") in pairs
    assert ("Step 1", "Step 2") in pairs, "the line inside is the child process"


async def test_a_non_contiguous_selection_is_refused_with_a_reason(
    client, db_session, process_map
):
    nodes, _ = await _chain(db_session, process_map.id)

    response = await client.post(
        f"/api/maps/{process_map.id}/subprocess",
        json={"node_ids": [str(nodes[0].id), str(nodes[3].id)]},
    )

    assert response.status_code == 422
    assert "connected" in response.json()["detail"]


async def test_a_refused_conversion_changes_nothing(client, db_session, process_map):
    nodes, _ = await _chain(db_session, process_map.id)
    before = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()

    await client.post(
        f"/api/maps/{process_map.id}/subprocess",
        json={"node_ids": [str(nodes[0].id), str(nodes[3].id)]},
    )

    after = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    assert len(after["nodes"]) == len(before["nodes"])
    assert after["version"] == before["version"]


async def test_converting_bumps_the_version(client, db_session, process_map):
    """A structural edit; an editor holding the old canvas should be told."""
    nodes, _ = await _chain(db_session, process_map.id)
    before = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()["version"]

    await client.post(
        f"/api/maps/{process_map.id}/subprocess",
        json={"node_ids": [str(nodes[1].id), str(nodes[2].id)]},
    )

    after = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()["version"]
    assert after == before + 1


async def test_one_element_is_refused_before_it_reaches_the_service(
    client, db_session, process_map
):
    nodes, _ = await _chain(db_session, process_map.id, count=2)

    response = await client.post(
        f"/api/maps/{process_map.id}/subprocess",
        json={"node_ids": [str(nodes[0].id)]},
    )

    assert response.status_code == 422


# ---------------------------------------------------------- linked processes


async def _second_map(db_session, name="Credit check") -> ProcessMap:
    row = ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=SYSTEM_USER_ID,
        name=name,
    )
    db_session.add(row)
    await db_session.flush()
    db_session.expunge(row)
    return row


async def test_a_child_process_lists_every_step_that_calls_it(
    client, db_session, process_map
):
    """One child, two parents — which is the point of linking rather than nesting."""
    child = await _second_map(db_session)
    other_parent = await _second_map(db_session, name="Onboarding")
    for parent_id, label in ((process_map.id, "Check them"), (other_parent.id, "Vet")):
        db_session.add(
            Node(
                id=uuid.uuid4(),
                map_id=parent_id,
                kind=node_kinds.ACTIVITY,
                subtype=node_kinds.SUBPROCESS,
                label=label,
                position_x=0,
                position_y=0,
                linked_map_id=child.id,
            )
        )
    await db_session.flush()

    response = await client.get(f"/api/maps/{child.id}/callers")

    assert response.status_code == 200
    callers = response.json()
    assert {c["node_label"] for c in callers} == {"Check them", "Vet"}
    assert {c["map_name"] for c in callers} == {"Test Map", "Onboarding"}


async def test_a_process_nothing_calls_has_no_callers(client, process_map):
    response = await client.get(f"/api/maps/{process_map.id}/callers")

    assert response.status_code == 200
    assert response.json() == []


async def test_deleting_a_linked_process_flags_the_caller_rather_than_crashing(
    client, db_session, process_map
):
    """The issue asks for this by name: a dangling reference, not a 500."""
    child = await _second_map(db_session)
    caller = Node(
        id=uuid.uuid4(),
        map_id=process_map.id,
        kind=node_kinds.ACTIVITY,
        subtype=node_kinds.SUBPROCESS,
        label="Check them",
        position_x=0,
        position_y=0,
        linked_map_id=child.id,
    )
    db_session.add(caller)
    await db_session.flush()

    deleted = await client.delete(f"/api/maps/{child.id}")

    assert deleted.status_code == 204, deleted.text
    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    step = next(n for n in canvas["nodes"] if n["label"] == "Check them")
    assert step["linked_map_id"] is None
    assert step["data"][node_kinds.LINK_LOST] == "Credit check", (
        "the name is kept: 'Credit check, which no longer exists' is far more "
        "use than 'a process that no longer exists'"
    )
