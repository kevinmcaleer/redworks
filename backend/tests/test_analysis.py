"""Analysis: colours, legends, Analyze overlays and playbacks."""
import uuid

from app.models import Node, node_kinds, properties, roles
from app.services import properties as properties_service
from tests.conftest import (
    SYSTEM_ORG_ID,
    authenticate,
    make_user,
    publish_map,
    requires_db,
)

pytestmark = requires_db


async def _activity(db_session, map_id, label, **extra) -> Node:
    row = Node(
        id=uuid.uuid4(),
        map_id=map_id,
        kind=node_kinds.ACTIVITY,
        subtype=node_kinds.NORMAL,
        label=label,
        position_x=0,
        position_y=0,
        **extra,
    )
    db_session.add(row)
    await db_session.flush()
    return row


# ------------------------------------------------------------------ colours


async def test_a_colour_survives_the_canvas_round_trip(client, process_map):
    save = await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "swimlanes": [],
            "nodes": [
                {
                    "local_id": "a",
                    "kind": "activity",
                    "subtype": "normal",
                    "label": "Pick",
                    "color": "#e53e3e",
                    "position_x": 0,
                    "position_y": 0,
                }
            ],
            "edges": [],
        },
    )
    assert save.status_code == 200

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    assert canvas["nodes"][0]["color"] == "#e53e3e"


async def test_colours_ride_snapshots(client, db_session, process_map):
    await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "swimlanes": [],
            "nodes": [
                {
                    "local_id": "a",
                    "kind": "activity",
                    "subtype": "normal",
                    "label": "Pick",
                    "color": "#e53e3e",
                    "position_x": 0,
                    "position_y": 0,
                }
            ],
            "edges": [],
        },
    )
    taken = (
        await client.post(f"/api/maps/{process_map.id}/snapshots", json={"name": ""})
    ).json()
    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/publish")

    published = (
        await client.get(f"/api/maps/{process_map.id}/canvas?published=true")
    ).json()
    # Taking the version also drew a start and an end around the step.
    colours = {node["label"]: node["color"] for node in published["nodes"]}
    assert colours["Pick"] == "#e53e3e"


# ------------------------------------------------------------------ legends


async def test_a_blueprint_explains_its_colours(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}/legend",
        json={
            "name": "Cost hotspots",
            "entries": [
                {"color": "#e53e3e", "label": "Costly"},
                {"color": "#38a169", "label": "Lean"},
            ],
        },
    )
    assert response.status_code == 200

    legend = (await client.get(f"/api/maps/{process_map.id}/legend")).json()
    assert legend["name"] == "Cost hotspots"
    assert legend["entries"][0] == {"color": "#e53e3e", "label": "Costly"}


async def test_a_blueprint_without_a_legend_says_so(client, process_map):
    assert (await client.get(f"/api/maps/{process_map.id}/legend")).json() is None


async def test_org_templates_are_admin_work(anon_client, db_session):
    member = await make_user(db_session, email="member@example.com", is_admin=False)
    await authenticate(anon_client, db_session, member)

    refused = await anon_client.post(
        "/api/legends", json={"name": "House", "entries": []}
    )
    assert refused.status_code == 403

    # Reading them is for everyone: the adopt menu is how they spread.
    assert (await anon_client.get("/api/legends")).status_code == 200


async def test_an_admin_curates_org_templates(client):
    created = await client.post(
        "/api/legends",
        json={"name": "House style", "entries": [{"color": "#805ad5", "label": "Automated"}]},
    )
    assert created.status_code == 201
    legend_id = created.json()["id"]

    updated = await client.put(
        f"/api/legends/{legend_id}",
        json={"name": "House style v2", "entries": [{"color": "#805ad5", "label": "Robot"}]},
    )
    assert updated.json()["entries"][0]["label"] == "Robot"

    assert (await client.delete(f"/api/legends/{legend_id}")).status_code == 204
    assert (await client.get("/api/legends")).json() == []


# ------------------------------------------------------------------ analyze


async def test_analyze_totals_cost_and_cycle_time(client, db_session, process_map):
    pick = await _activity(db_session, process_map.id, "Pick")
    pack = await _activity(db_session, process_map.id, "Pack")
    await properties_service.write(
        db_session, properties.NODE, pick.id,
        {properties.COST: 100, properties.WORK_TIME: 10, properties.WAIT_TIME: 20},
        SYSTEM_ORG_ID,
    )
    await properties_service.write(
        db_session, properties.NODE, pack.id,
        {properties.COST: 250, properties.WORK_TIME: 5},
        SYSTEM_ORG_ID,
    )

    analyze = (await client.get(f"/api/maps/{process_map.id}/analyze")).json()

    by_key = {attribute["key"]: attribute for attribute in analyze["attributes"]}
    assert by_key["cost"]["total"] == 350
    assert by_key["cost"]["max"] == 250
    # Bars land on exactly the elements holding values.
    assert {entry["node_id"] for entry in by_key["cost"]["values"]} == {
        str(pick.id),
        str(pack.id),
    }
    assert by_key["cycle_time"]["total"] == 35


async def test_analyze_counts_what_it_cannot_sum(client, db_session, process_map):
    pick = await _activity(db_session, process_map.id, "Pick")
    pack = await _activity(db_session, process_map.id, "Pack")
    await properties_service.write(
        db_session, properties.NODE, pick.id, {properties.RISK: "high"}, SYSTEM_ORG_ID
    )
    await properties_service.write(
        db_session, properties.NODE, pack.id, {properties.RISK: "high"}, SYSTEM_ORG_ID
    )

    analyze = (await client.get(f"/api/maps/{process_map.id}/analyze")).json()

    risk = next(a for a in analyze["attributes"] if a["key"] == "risk")
    assert risk["total"] is None
    assert risk["counts"] == [{"value": "high", "count": 2}]


async def test_an_undocumented_map_has_nothing_to_analyze(client, process_map):
    analyze = (await client.get(f"/api/maps/{process_map.id}/analyze")).json()

    assert analyze["attributes"] == []


async def test_a_viewer_analyzes_the_published_version(
    client, db_session, process_map
):
    pick = await _activity(db_session, process_map.id, "Pick")
    await properties_service.write(
        db_session, properties.NODE, pick.id, {properties.COST: 100}, SYSTEM_ORG_ID
    )
    await publish_map(db_session, process_map)
    # Documented differently since publishing.
    await properties_service.write(
        db_session, properties.NODE, pick.id, {properties.COST: 999}, SYSTEM_ORG_ID
    )

    viewer = await make_user(
        db_session, email="viewer@example.com", role=roles.VIEWER, is_admin=False
    )
    await authenticate(client, db_session, viewer)

    analyze = (await client.get(f"/api/maps/{process_map.id}/analyze")).json()
    cost = next(a for a in analyze["attributes"] if a["key"] == "cost")
    assert cost["total"] == 100


# ---------------------------------------------------------------- playbacks


async def _drawn_steps(client, process_map) -> list[str]:
    save = (
        await client.put(
            f"/api/maps/{process_map.id}/canvas",
            json={
                "version": 1,
                "swimlanes": [],
                "nodes": [
                    {
                        "local_id": local,
                        "kind": "activity",
                        "subtype": "normal",
                        "label": local,
                        "position_x": index * 100,
                        "position_y": 0,
                    }
                    for index, local in enumerate(["pick", "pack", "ship"])
                ],
                "edges": [],
            },
        )
    ).json()
    return [save["node_ids"]["pick"], save["node_ids"]["pack"], save["node_ids"]["ship"]]


async def test_a_playback_stores_its_name_description_and_path(
    client, process_map
):
    steps = await _drawn_steps(client, process_map)

    created = await client.post(
        f"/api/maps/{process_map.id}/playbacks",
        json={
            "name": "Happy path",
            "description": "The order that goes right",
            "steps": steps,
        },
    )

    assert created.status_code == 201
    listed = (await client.get(f"/api/maps/{process_map.id}/playbacks")).json()
    assert listed[0]["name"] == "Happy path"
    assert listed[0]["description"] == "The order that goes right"
    assert listed[0]["steps"] == steps


async def test_the_eleventh_playback_is_refused(client, process_map):
    steps = await _drawn_steps(client, process_map)
    for index in range(10):
        response = await client.post(
            f"/api/maps/{process_map.id}/playbacks",
            json={"name": f"Playback {index + 1}", "steps": steps[:1]},
        )
        assert response.status_code == 201

    eleventh = await client.post(
        f"/api/maps/{process_map.id}/playbacks",
        json={"name": "One too many", "steps": steps[:1]},
    )

    assert eleventh.status_code == 422
    assert "at most 10" in eleventh.json()["detail"]


async def test_a_step_must_be_an_element_of_this_map(client, process_map):
    response = await client.post(
        f"/api/maps/{process_map.id}/playbacks",
        json={"name": "Broken", "steps": [str(uuid.uuid4())]},
    )

    assert response.status_code == 422


async def test_playbacks_can_be_reshaped_and_deleted(client, process_map):
    steps = await _drawn_steps(client, process_map)
    created = (
        await client.post(
            f"/api/maps/{process_map.id}/playbacks",
            json={"name": "Draft", "steps": steps},
        )
    ).json()

    updated = await client.put(
        f"/api/maps/{process_map.id}/playbacks/{created['id']}",
        json={"name": "Final", "description": "Pruned", "steps": steps[:2]},
    )
    assert updated.json()["steps"] == steps[:2]

    assert (
        await client.delete(f"/api/maps/{process_map.id}/playbacks/{created['id']}")
    ).status_code == 204
    assert (await client.get(f"/api/maps/{process_map.id}/playbacks")).json() == []


async def test_snapshots_taken_after_this_chunk_restore_playbacks_intact(
    client, process_map
):
    steps = await _drawn_steps(client, process_map)
    await client.post(
        f"/api/maps/{process_map.id}/playbacks",
        json={"name": "Happy path", "description": "Keep me", "steps": steps},
    )
    taken = (
        await client.post(f"/api/maps/{process_map.id}/snapshots", json={"name": ""})
    ).json()

    # The playback is deleted, then the snapshot brings it back.
    playbacks = (await client.get(f"/api/maps/{process_map.id}/playbacks")).json()
    await client.delete(
        f"/api/maps/{process_map.id}/playbacks/{playbacks[0]['id']}"
    )
    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/restore")

    restored = (await client.get(f"/api/maps/{process_map.id}/playbacks")).json()
    assert restored[0]["name"] == "Happy path"
    assert restored[0]["description"] == "Keep me"
    assert restored[0]["steps"] == steps


async def test_a_viewer_runs_the_published_playbacks(
    client, db_session, process_map
):
    steps = await _drawn_steps(client, process_map)
    await client.post(
        f"/api/maps/{process_map.id}/playbacks",
        json={"name": "The pitch", "steps": steps},
    )
    taken = (
        await client.post(f"/api/maps/{process_map.id}/snapshots", json={"name": ""})
    ).json()
    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/publish")
    # Renamed since publishing; the viewer must not see this.
    playbacks = (await client.get(f"/api/maps/{process_map.id}/playbacks")).json()
    await client.put(
        f"/api/maps/{process_map.id}/playbacks/{playbacks[0]['id']}",
        json={"name": "WIP rename", "steps": steps},
    )

    viewer = await make_user(
        db_session, email="viewer@example.com", role=roles.VIEWER, is_admin=False
    )
    await authenticate(client, db_session, viewer)

    published = (await client.get(f"/api/maps/{process_map.id}/playbacks")).json()
    assert [p["name"] for p in published] == ["The pitch"]
    assert published[0]["steps"] == steps
