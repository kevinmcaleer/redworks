"""Per-element CRUD for swimlanes, nodes and edges."""
import uuid

import pytest

from tests.conftest import requires_db

pytestmark = requires_db


async def make_node(client, map_id, label="Task", **extra) -> dict:
    body = {"kind": "activity", "subtype": "normal", "label": label, "position_x": 0, "position_y": 0}
    body.update(extra)
    response = await client.post(f"/api/maps/{map_id}/nodes", json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def make_lane(client, map_id, name="Finance", **extra) -> dict:
    body = {"name": name}
    body.update(extra)
    response = await client.post(f"/api/maps/{map_id}/swimlanes", json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def make_milestone(client, map_id, name="Capture", **extra) -> dict:
    body = {"name": name}
    body.update(extra)
    response = await client.post(f"/api/maps/{map_id}/milestones", json=body)
    assert response.status_code == 201, response.text
    return response.json()


# --------------------------------------------------------------- swimlanes


async def test_create_and_list_swimlanes(client, process_map):
    await make_lane(client, process_map.id, "Finance", order_index=1)
    await make_lane(client, process_map.id, "Legal", order_index=0)

    response = await client.get(f"/api/maps/{process_map.id}/swimlanes")

    assert response.status_code == 200
    assert [lane["name"] for lane in response.json()] == ["Legal", "Finance"], (
        "lanes should come back in order_index order"
    )


async def test_swimlane_defaults_apply(client, process_map):
    lane = await make_lane(client, process_map.id)

    assert lane["order_index"] == 0
    assert lane["role"] is None
    assert lane["color"] is None


async def test_update_swimlane(client, process_map):
    lane = await make_lane(client, process_map.id)

    response = await client.put(
        f"/api/maps/{process_map.id}/swimlanes/{lane['id']}",
        json={"name": "Renamed", "color": "#ff0000"},
    )

    assert response.status_code == 200
    assert response.json()["name"] == "Renamed"
    assert response.json()["color"] == "#ff0000"


async def test_delete_swimlane_unassigns_its_nodes(client, process_map):
    """A lane going away must not take its nodes with it."""
    lane = await make_lane(client, process_map.id)
    node = await make_node(client, process_map.id, swimlane_id=lane["id"])

    response = await client.delete(
        f"/api/maps/{process_map.id}/swimlanes/{lane['id']}"
    )

    assert response.status_code == 204
    nodes = (await client.get(f"/api/maps/{process_map.id}/nodes")).json()
    assert [n["id"] for n in nodes] == [node["id"]]
    assert nodes[0]["swimlane_id"] is None


async def test_swimlane_of_other_map_404s(client, process_map, db_session):
    from app.api.deps import SYSTEM_ORG_ID, SYSTEM_USER_ID
    from app.models import ProcessMap

    other = ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=SYSTEM_USER_ID,
        name="Other",
    )
    db_session.add(other)
    await db_session.flush()
    lane = await make_lane(client, other.id)

    response = await client.put(
        f"/api/maps/{process_map.id}/swimlanes/{lane['id']}", json={"name": "Nope"}
    )

    assert response.status_code == 404


# -------------------------------------------------------------- milestones


async def test_create_and_list_milestones(client, process_map):
    await make_milestone(client, process_map.id, "Fulfil", order_index=1)
    await make_milestone(client, process_map.id, "Capture", order_index=0)

    response = await client.get(f"/api/maps/{process_map.id}/milestones")

    assert response.status_code == 200
    assert [m["name"] for m in response.json()] == ["Capture", "Fulfil"]


async def test_update_milestone(client, process_map):
    created = await make_milestone(client, process_map.id)

    response = await client.put(
        f"/api/maps/{process_map.id}/milestones/{created['id']}",
        json={"name": "Renamed", "color": "#ff0000"},
    )

    assert response.status_code == 200
    assert response.json()["name"] == "Renamed"
    assert response.json()["color"] == "#ff0000"


async def test_delete_milestone_unassigns_its_activities(client, process_map):
    """A stage going away must not take the work in it."""
    created = await make_milestone(client, process_map.id)
    node = await make_node(client, process_map.id, milestone_id=created["id"])

    response = await client.delete(
        f"/api/maps/{process_map.id}/milestones/{created['id']}"
    )

    assert response.status_code == 204
    nodes = (await client.get(f"/api/maps/{process_map.id}/nodes")).json()
    assert [n["id"] for n in nodes] == [node["id"]]
    assert nodes[0]["milestone_id"] is None


async def test_a_node_cannot_join_a_milestone_on_another_map(
    client, process_map, db_session
):
    from app.api.deps import SYSTEM_ORG_ID
    from app.models import ProcessMap

    other = ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=process_map.created_by,
        name="Other map",
    )
    db_session.add(other)
    await db_session.flush()
    stranger = await make_milestone(client, other.id)

    response = await client.post(
        f"/api/maps/{process_map.id}/nodes",
        json={
            "kind": "activity",
            "subtype": "normal",
            "position_x": 0,
            "position_y": 0,
            "milestone_id": stranger["id"],
        },
    )

    assert response.status_code == 404


# ------------------------------------------------------------------- nodes


async def test_create_node_applies_defaults(client, process_map):
    node = await make_node(client, process_map.id, "Review")

    assert node["label"] == "Review"
    assert node["data"] == {}
    assert node["swimlane_id"] is None
    assert node["width"] is None


async def test_create_node_with_data_payload(client, process_map):
    node = await make_node(client, process_map.id, data={"colour": "red", "n": 3})

    assert node["data"] == {"colour": "red", "n": 3}


async def test_create_node_rejects_lane_from_another_map(
    client, process_map, db_session
):
    from app.api.deps import SYSTEM_ORG_ID, SYSTEM_USER_ID
    from app.models import ProcessMap

    other = ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=SYSTEM_USER_ID,
        name="Other",
    )
    db_session.add(other)
    await db_session.flush()
    foreign_lane = await make_lane(client, other.id)

    response = await client.post(
        f"/api/maps/{process_map.id}/nodes",
        json={
            "kind": "activity", "subtype": "normal",
            "position_x": 0,
            "position_y": 0,
            "swimlane_id": foreign_lane["id"],
        },
    )

    assert response.status_code == 404


async def test_update_node_moves_it(client, process_map):
    node = await make_node(client, process_map.id)

    response = await client.put(
        f"/api/maps/{process_map.id}/nodes/{node['id']}",
        json={"position_x": 250.5, "position_y": -10},
    )

    assert response.status_code == 200
    assert response.json()["position_x"] == 250.5
    assert response.json()["position_y"] == -10
    assert response.json()["label"] == "Task", "unsupplied field changed"


async def test_delete_node_removes_attached_edges(client, process_map):
    a = await make_node(client, process_map.id, "A")
    b = await make_node(client, process_map.id, "B")
    await client.post(
        f"/api/maps/{process_map.id}/edges",
        json={"source_node_id": a["id"], "target_node_id": b["id"]},
    )

    response = await client.delete(f"/api/maps/{process_map.id}/nodes/{a['id']}")

    assert response.status_code == 204
    assert (await client.get(f"/api/maps/{process_map.id}/edges")).json() == []


async def test_node_missing_required_position_is_rejected(client, process_map):
    response = await client.post(
        f"/api/maps/{process_map.id}/nodes", json={"kind": "activity", "subtype": "normal"}
    )

    assert response.status_code == 422


async def test_unknown_node_404s(client, process_map):
    response = await client.get(
        f"/api/maps/{process_map.id}/nodes"
    )
    assert response.status_code == 200

    response = await client.put(
        f"/api/maps/{process_map.id}/nodes/{uuid.uuid4()}", json={"label": "x"}
    )
    assert response.status_code == 404


async def test_an_unknown_kind_subtype_pair_is_refused(client, process_map):
    """Reads tolerate a future vocabulary; writes do not tolerate a typo."""
    response = await client.post(
        f"/api/maps/{process_map.id}/nodes",
        json={
            "kind": "gateway",
            "subtype": "normal",
            "position_x": 0,
            "position_y": 0,
        },
    )

    assert response.status_code == 422
    assert "exclusive" in response.text, "the message should say what is allowed"


async def test_a_node_cannot_be_its_own_parent(client, process_map):
    """A cycle here is one the outline would recurse through forever."""
    node = await make_node(client, process_map.id)

    response = await client.put(
        f"/api/maps/{process_map.id}/nodes/{node['id']}",
        json={"parent_node_id": node["id"]},
    )

    assert response.status_code == 422


async def test_nesting_a_node_under_one_from_another_map_404s(
    client, process_map, db_session
):
    from app.api.deps import SYSTEM_ORG_ID
    from app.models import ProcessMap

    other = ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=process_map.created_by,
        name="Other map for parents",
    )
    db_session.add(other)
    await db_session.flush()
    stranger = await make_node(client, other.id)
    node = await make_node(client, process_map.id)

    response = await client.put(
        f"/api/maps/{process_map.id}/nodes/{node['id']}",
        json={"parent_node_id": stranger["id"]},
    )

    assert response.status_code == 404


# ------------------------------------------------------------------- edges


async def test_create_and_list_edges(client, process_map):
    a = await make_node(client, process_map.id, "A")
    b = await make_node(client, process_map.id, "B")

    created = await client.post(
        f"/api/maps/{process_map.id}/edges",
        json={
            "source_node_id": a["id"],
            "target_node_id": b["id"],
            "label": "Yes",
        },
    )

    assert created.status_code == 201, created.text
    assert created.json()["edge_type"] == "default"
    assert created.json()["waypoints"] == []

    listed = await client.get(f"/api/maps/{process_map.id}/edges")
    assert len(listed.json()) == 1


async def test_edge_to_node_on_another_map_is_rejected(
    client, process_map, db_session
):
    from app.api.deps import SYSTEM_ORG_ID, SYSTEM_USER_ID
    from app.models import ProcessMap

    other = ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=SYSTEM_USER_ID,
        name="Other",
    )
    db_session.add(other)
    await db_session.flush()
    local = await make_node(client, process_map.id, "Local")
    foreign = await make_node(client, other.id, "Foreign")

    response = await client.post(
        f"/api/maps/{process_map.id}/edges",
        json={"source_node_id": local["id"], "target_node_id": foreign["id"]},
    )

    assert response.status_code == 404


async def test_update_edge_label_and_waypoints(client, process_map):
    a = await make_node(client, process_map.id, "A")
    b = await make_node(client, process_map.id, "B")
    edge = (
        await client.post(
            f"/api/maps/{process_map.id}/edges",
            json={"source_node_id": a["id"], "target_node_id": b["id"]},
        )
    ).json()

    response = await client.put(
        f"/api/maps/{process_map.id}/edges/{edge['id']}",
        json={"label": "No", "waypoints": [{"x": 1, "y": 2}]},
    )

    assert response.status_code == 200
    assert response.json()["label"] == "No"
    assert response.json()["waypoints"] == [{"x": 1, "y": 2}]


async def test_delete_edge(client, process_map):
    a = await make_node(client, process_map.id, "A")
    b = await make_node(client, process_map.id, "B")
    edge = (
        await client.post(
            f"/api/maps/{process_map.id}/edges",
            json={"source_node_id": a["id"], "target_node_id": b["id"]},
        )
    ).json()

    response = await client.delete(f"/api/maps/{process_map.id}/edges/{edge['id']}")

    assert response.status_code == 204
    assert (await client.get(f"/api/maps/{process_map.id}/edges")).json() == []


async def test_unknown_edge_404s(client, process_map):
    response = await client.delete(
        f"/api/maps/{process_map.id}/edges/{uuid.uuid4()}"
    )

    assert response.status_code == 404


@pytest.mark.parametrize("collection", ["nodes", "edges", "swimlanes"])
async def test_collections_on_unknown_map_404(client, collection):
    response = await client.get(f"/api/maps/{uuid.uuid4()}/{collection}")

    assert response.status_code == 404


async def test_an_unnamed_milestone_can_be_saved(client, process_map):
    """The discovery map lets you make a stage and name it later.

    The diagram carries milestones through on every save, so requiring a name
    here made an unnamed stage break saving from a view that does not even show
    milestones.
    """
    response = await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "milestones": [{"local_id": "m1", "name": ""}],
            "nodes": [],
        },
    )

    assert response.status_code == 200, response.text
    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    assert canvas["milestones"][0]["name"] == ""
