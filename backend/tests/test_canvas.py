"""Bulk canvas save — the persistence contract Roadmap 02 and 16 build on."""
import uuid

from sqlalchemy import func, select

from app.models import ImprovementArea, Node
from tests.conftest import requires_db

pytestmark = requires_db


def canvas_payload(version: int = 1) -> dict:
    """A two-node, one-edge, one-lane canvas using client-side local ids."""
    return {
        "version": version,
        "swimlanes": [{"local_id": "lane-1", "name": "Finance", "order_index": 0}],
        "nodes": [
            {
                "local_id": "n1",
                "kind": "event", "subtype": "start_normal",
                "label": "Begin",
                "position_x": 0,
                "position_y": 0,
                "swimlane_local_id": "lane-1",
            },
            {
                "local_id": "n2",
                "kind": "activity", "subtype": "normal",
                "label": "Review",
                "position_x": 200,
                "position_y": 0,
            },
        ],
        "edges": [
            {
                "local_id": "e1",
                "source_local_id": "n1",
                "target_local_id": "n2",
                "label": "Yes",
            }
        ],
    }


async def test_save_canvas_persists_and_returns_id_mapping(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}/canvas", json=canvas_payload()
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["version"] == 2, "version must increment"
    assert set(body["node_ids"]) == {"n1", "n2"}
    assert set(body["edge_ids"]) == {"e1"}
    assert set(body["swimlane_ids"]) == {"lane-1"}


async def test_saved_canvas_reloads_identically(client, process_map):
    save = await client.put(
        f"/api/maps/{process_map.id}/canvas", json=canvas_payload()
    )
    node_ids = save.json()["node_ids"]

    response = await client.get(f"/api/maps/{process_map.id}/canvas")

    assert response.status_code == 200
    body = response.json()
    assert body["version"] == 2
    assert {n["label"] for n in body["nodes"]} == {"Begin", "Review"}
    assert len(body["edges"]) == 1
    assert body["edges"][0]["source_node_id"] == node_ids["n1"]
    assert body["edges"][0]["target_node_id"] == node_ids["n2"]


async def test_node_is_linked_to_swimlane_by_local_id(client, process_map):
    save = await client.put(
        f"/api/maps/{process_map.id}/canvas", json=canvas_payload()
    )
    lane_id = save.json()["swimlane_ids"]["lane-1"]

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()

    begin = next(n for n in canvas["nodes"] if n["label"] == "Begin")
    review = next(n for n in canvas["nodes"] if n["label"] == "Review")
    assert begin["swimlane_id"] == lane_id
    assert review["swimlane_id"] is None


async def test_second_save_replaces_rather_than_appends(client, process_map):
    await client.put(f"/api/maps/{process_map.id}/canvas", json=canvas_payload())

    replacement = canvas_payload(version=2)
    replacement["nodes"] = [
        {
            "local_id": "only",
            "kind": "activity", "subtype": "normal",
            "label": "Only One",
            "position_x": 5,
            "position_y": 5,
        }
    ]
    replacement["edges"] = []
    await client.put(f"/api/maps/{process_map.id}/canvas", json=replacement)

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    assert [n["label"] for n in canvas["nodes"]] == ["Only One"]
    assert canvas["edges"] == []
    assert canvas["version"] == 3


async def test_stale_version_returns_409(client, process_map):
    await client.put(f"/api/maps/{process_map.id}/canvas", json=canvas_payload())

    stale = await client.put(
        f"/api/maps/{process_map.id}/canvas", json=canvas_payload(version=1)
    )

    assert stale.status_code == 409
    assert "version" in stale.json()["detail"].lower()


async def test_stale_save_changes_nothing(client, process_map, db_session):
    """The 409 must be a no-op, not a partial wipe."""
    await client.put(f"/api/maps/{process_map.id}/canvas", json=canvas_payload())
    before = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()

    stale = canvas_payload(version=1)
    stale["nodes"] = []
    stale["edges"] = []
    stale["swimlanes"] = []
    response = await client.put(f"/api/maps/{process_map.id}/canvas", json=stale)

    assert response.status_code == 409
    after = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    assert after["version"] == before["version"]
    assert len(after["nodes"]) == 2
    assert len(after["edges"]) == 1
    assert len(after["swimlanes"]) == 1


async def test_edge_referencing_unknown_node_is_rejected(client, process_map):
    payload = canvas_payload()
    payload["edges"][0]["target_local_id"] = "does-not-exist"

    response = await client.put(f"/api/maps/{process_map.id}/canvas", json=payload)

    assert response.status_code == 422
    assert "does-not-exist" in response.json()["detail"]


async def test_node_referencing_unknown_swimlane_is_rejected(client, process_map):
    payload = canvas_payload()
    payload["nodes"][0]["swimlane_local_id"] = "ghost-lane"

    response = await client.put(f"/api/maps/{process_map.id}/canvas", json=payload)

    assert response.status_code == 422


async def test_empty_canvas_save_clears_everything(client, process_map):
    await client.put(f"/api/maps/{process_map.id}/canvas", json=canvas_payload())

    response = await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={"version": 2, "swimlanes": [], "nodes": [], "edges": []},
    )

    assert response.status_code == 200
    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    assert canvas["nodes"] == []
    assert canvas["edges"] == []
    assert canvas["swimlanes"] == []


def reloaded_payload(canvas: dict, version: int) -> dict:
    """What a client sends back after loading — persisted ids as local ids.

    This is the shape ``canvasMapper.toSavePayload`` produces, and the reason
    a save can match elements by identity instead of recreating them.
    """
    return {
        "version": version,
        "swimlanes": [
            {
                "local_id": lane["id"],
                "name": lane["name"],
                "order_index": lane["order_index"],
            }
            for lane in canvas["swimlanes"]
        ],
        "nodes": [
            {
                "local_id": node["id"],
                "kind": node["kind"],
                "subtype": node["subtype"],
                "label": node["label"],
                "position_x": node["position_x"],
                "position_y": node["position_y"],
            }
            for node in canvas["nodes"]
        ],
        "edges": [
            {
                "local_id": edge["id"],
                "source_local_id": edge["source_node_id"],
                "target_local_id": edge["target_node_id"],
                "label": edge["label"],
            }
            for edge in canvas["edges"]
        ],
    }


async def test_resaving_a_loaded_canvas_keeps_every_id(client, process_map):
    """Ids must survive a round trip, or anything referencing a node breaks.

    The discovery map holds the same nodes; if a diagram save reassigned their
    ids, every activity would fall out of its milestone.
    """
    await client.put(f"/api/maps/{process_map.id}/canvas", json=canvas_payload())
    before = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()

    await client.put(
        f"/api/maps/{process_map.id}/canvas", json=reloaded_payload(before, version=2)
    )

    after = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    assert [n["id"] for n in after["nodes"]] == [n["id"] for n in before["nodes"]]
    assert [e["id"] for e in after["edges"]] == [e["id"] for e in before["edges"]]
    assert [s["id"] for s in after["swimlanes"]] == [s["id"] for s in before["swimlanes"]]


async def test_resaving_keeps_an_improvement_area_attached(
    client, process_map, db_session
):
    """The anchor survives too — detaching it was only ever damage control."""
    await client.put(f"/api/maps/{process_map.id}/canvas", json=canvas_payload())
    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    node_id = uuid.UUID(canvas["nodes"][0]["id"])
    db_session.add(
        ImprovementArea(
            id=uuid.uuid4(),
            map_id=process_map.id,
            node_id=node_id,
            created_by=process_map.created_by,
            title="Too slow",
        )
    )
    await db_session.flush()

    await client.put(
        f"/api/maps/{process_map.id}/canvas", json=reloaded_payload(canvas, version=2)
    )

    area = await db_session.scalar(
        select(ImprovementArea).where(ImprovementArea.map_id == process_map.id)
    )
    await db_session.refresh(area)
    assert area.node_id == node_id, "the flagged node still exists, so the anchor holds"


async def test_reordering_swimlanes_is_allowed_despite_the_unique_index(
    client, process_map
):
    """Two lanes swap indices, which passes through a duplicate on the way.

    The constraint is deferred to commit precisely so this is legal.
    """
    await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "swimlanes": [
                {"local_id": "a", "name": "Finance", "order_index": 0},
                {"local_id": "b", "name": "Legal", "order_index": 1},
            ],
        },
    )
    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    swapped = reloaded_payload(canvas, version=2)
    swapped["swimlanes"][0]["order_index"] = 1
    swapped["swimlanes"][1]["order_index"] = 0

    response = await client.put(f"/api/maps/{process_map.id}/canvas", json=swapped)

    assert response.status_code == 200, response.text
    after = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    assert [lane["name"] for lane in after["swimlanes"]] == ["Legal", "Finance"]


async def test_save_preserves_improvement_areas_by_detaching_them(
    client, process_map, db_session
):
    """A node genuinely deleted takes its anchor to map level, not with it."""
    save = await client.put(
        f"/api/maps/{process_map.id}/canvas", json=canvas_payload()
    )
    node_id = uuid.UUID(save.json()["node_ids"]["n1"])
    db_session.add(
        ImprovementArea(
            id=uuid.uuid4(),
            map_id=process_map.id,
            node_id=node_id,
            created_by=process_map.created_by,
            title="Too slow",
        )
    )
    await db_session.flush()

    await client.put(
        f"/api/maps/{process_map.id}/canvas", json=canvas_payload(version=2)
    )

    area = await db_session.scalar(
        select(ImprovementArea).where(ImprovementArea.map_id == process_map.id)
    )
    await db_session.refresh(area)
    assert area is not None, "improvement area was deleted by a canvas save"
    assert area.node_id is None, "stale node reference should be cleared"
    assert area.title == "Too slow"


async def test_canvas_of_unknown_map_404s(client):
    response = await client.get(f"/api/maps/{uuid.uuid4()}/canvas")

    assert response.status_code == 404


async def test_save_to_unknown_map_404s(client):
    response = await client.put(
        f"/api/maps/{uuid.uuid4()}/canvas", json=canvas_payload()
    )

    assert response.status_code == 404


async def test_version_below_one_is_rejected(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}/canvas", json=canvas_payload(version=0)
    )

    assert response.status_code == 422


async def test_save_does_not_leak_nodes_across_maps(client, db_session, process_map):
    from app.api.deps import SYSTEM_ORG_ID, SYSTEM_USER_ID
    from app.models import ProcessMap

    other = ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=SYSTEM_USER_ID,
        name="Other Map",
    )
    db_session.add(other)
    await db_session.flush()

    await client.put(f"/api/maps/{process_map.id}/canvas", json=canvas_payload())
    await client.put(f"/api/maps/{other.id}/canvas", json=canvas_payload())

    # Clearing one map must leave the other intact.
    await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={"version": 2, "swimlanes": [], "nodes": [], "edges": []},
    )

    remaining = await db_session.scalar(
        select(func.count()).select_from(Node).where(Node.map_id == other.id)
    )
    assert remaining == 2
