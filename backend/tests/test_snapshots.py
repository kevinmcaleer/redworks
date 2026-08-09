"""Versioning and publishing: snapshots, restore, publish, revision history.

The property under test throughout: work-in-progress is not the public truth.
A viewer sees the published snapshot, identical on every view, however hard an
editor is editing — and a blueprint never published does not exist for them.
"""
import uuid

import pytest

from app.models import ProcessMap, Snapshot, roles
from app.services import snapshots as snapshots_service
from tests.conftest import SYSTEM_ORG_ID, authenticate, make_user, requires_db

pytestmark = requires_db


def canvas_payload(version: int) -> dict:
    return {
        "version": version,
        "swimlanes": [{"local_id": "lane1", "name": "Warehouse"}],
        "milestones": [{"local_id": "m1", "name": "Ordering"}],
        "nodes": [
            {
                "local_id": "start",
                "kind": "event",
                "subtype": "start_normal",
                "position_x": 0,
                "position_y": 0,
            },
            {
                "local_id": "pick",
                "kind": "activity",
                "subtype": "normal",
                "label": "Pick stock",
                "participant": "Warehouse",
                "position_x": 100,
                "position_y": 0,
                "swimlane_local_id": "lane1",
                "milestone_local_id": "m1",
            },
        ],
        "edges": [
            {"local_id": "e1", "source_local_id": "start", "target_local_id": "pick"}
        ],
    }


async def draw(client, map_id, version=1) -> dict:
    """Put a small real blueprint on the map; returns local_id -> node id."""
    response = await client.put(
        f"/api/maps/{map_id}/canvas", json=canvas_payload(version)
    )
    assert response.status_code == 200, response.text
    return response.json()["node_ids"]


async def snapshot(client, map_id, name="") -> dict:
    response = await client.post(f"/api/maps/{map_id}/snapshots", json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()


async def current_version(client, map_id) -> int:
    return (await client.get(f"/api/maps/{map_id}")).json()["version"]


async def as_viewer(client, db_session):
    viewer = await make_user(
        db_session, email="viewer@example.com", role=roles.VIEWER, is_admin=False
    )
    await authenticate(client, db_session, viewer)


# ---------------------------------------------------------------- snapshots


async def test_snapshots_are_numbered_in_sequence(client, process_map):
    first = await snapshot(client, process_map.id, "Before the audit")
    second = await snapshot(client, process_map.id)

    assert first["version"] == 1
    assert second["version"] == 2
    assert first["name"] == "Before the audit"
    # Blank names get the version label, so the list never shows nothing.
    assert second["name"] == "Version 2"


async def test_a_snapshot_bumps_the_map_version(client, process_map):
    before = await current_version(client, process_map.id)

    await snapshot(client, process_map.id)

    assert await current_version(client, process_map.id) == before + 1


async def test_snapshot_content_cannot_be_mutated(client, process_map):
    """Immutability by construction: there is no route that accepts a payload."""
    taken = await snapshot(client, process_map.id)

    response = await client.put(
        f"/api/maps/{process_map.id}/snapshots/{taken['id']}",
        json={"payload": {"nodes": []}},
    )

    assert response.status_code == 405


async def test_the_list_names_its_authors_and_the_published_one(
    client, process_map
):
    taken = await snapshot(client, process_map.id, "Reviewed")
    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/publish")

    listed = (await client.get(f"/api/maps/{process_map.id}/snapshots")).json()

    assert listed[0]["name"] == "Reviewed"
    assert listed[0]["published"] is True
    assert listed[0]["created_by_label"] == "Kev"


# ------------------------------------------------------------------ restore


async def test_restore_replaces_the_working_version(client, db_session, process_map):
    nodes = await draw(client, process_map.id)
    version = await current_version(client, process_map.id)
    await client.put(
        f"/api/maps/{process_map.id}/details/node/{nodes['pick']}",
        json={"properties": {"systems": ["SAP"]}, "documentation": "Aisle four."},
    )
    taken = await snapshot(client, process_map.id)

    # Editing continues: rename the step, change its property.
    version = await current_version(client, process_map.id)
    edited = canvas_payload(version)
    edited["nodes"][1]["label"] = "Pick stock v2"
    await client.put(f"/api/maps/{process_map.id}/canvas", json=edited)
    await client.put(
        f"/api/maps/{process_map.id}/details/node/{nodes['pick']}",
        json={"properties": {"systems": ["Spreadsheet"]}, "documentation": None},
    )

    restored = await client.post(
        f"/api/maps/{process_map.id}/snapshots/{taken['id']}/restore"
    )
    assert restored.status_code == 200

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    labels = {node["label"] for node in canvas["nodes"]}
    assert "Pick stock" in labels and "Pick stock v2" not in labels

    details = (
        await client.get(f"/api/maps/{process_map.id}/details/node/{nodes['pick']}")
    ).json()
    assert details["properties"]["systems"] == ["SAP"]
    assert details["documentation"] == "Aisle four."


async def test_restore_keeps_element_ids_and_their_problems(
    client, process_map
):
    """An element that survived keeps its id — and with it its problems."""
    nodes = await draw(client, process_map.id)
    await client.post(
        f"/api/maps/{process_map.id}/details/node/{nodes['pick']}/problems",
        json={"title": "Stock counts drift"},
    )
    taken = await snapshot(client, process_map.id)

    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/restore")

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    pick = next(n for n in canvas["nodes"] if n["label"] == "Pick stock")
    assert pick["id"] == nodes["pick"]
    details = (
        await client.get(f"/api/maps/{process_map.id}/details/node/{nodes['pick']}")
    ).json()
    assert [p["title"] for p in details["problems"]] == ["Stock counts drift"]


async def test_restore_is_itself_a_revision(client, process_map):
    taken = await snapshot(client, process_map.id, "Checkpoint")

    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/restore")

    history = (await client.get(f"/api/maps/{process_map.id}/revisions")).json()
    kinds = [event["change_type"] for event in history["events"]]
    assert "snapshot.restored" in kinds


# ------------------------------------------------------- payload versioning


async def test_an_old_payload_restores_after_a_newer_field_is_added(
    client, db_session, process_map, monkeypatch
):
    """The reader-migration strategy: old snapshots are lifted on the way in."""
    await draw(client, process_map.id)
    taken = await snapshot(client, process_map.id)
    written_at = taken["schema_version"]
    assert written_at == snapshots_service.CURRENT_SCHEMA_VERSION

    # A later chunk extends the payload: the next version adds a field, with
    # an upgrade that gives older payloads the default the new reader expects.
    newer = written_at + 1
    monkeypatch.setattr(snapshots_service, "CURRENT_SCHEMA_VERSION", newer)
    monkeypatch.setitem(
        snapshots_service.UPGRADES,
        newer,
        lambda payload: {
            **payload,
            "schema_version": newer,
            "map": {**payload["map"], "description": "[migrated]"},
        },
    )

    response = await client.post(
        f"/api/maps/{process_map.id}/snapshots/{taken['id']}/restore"
    )

    assert response.status_code == 200
    described = (await client.get(f"/api/maps/{process_map.id}")).json()
    assert described["description"] == "[migrated]"


async def test_a_v1_payload_reads_as_a_v2_payload_with_no_playbacks(
    client, db_session, process_map
):
    """The real registered upgrade: Roadmap 13 added playbacks to the payload."""
    taken = await snapshot(client, process_map.id)
    row = await db_session.get(Snapshot, uuid.UUID(taken["id"]))
    # Rewind the stored payload to the shape Roadmap 12 wrote.
    v1 = {
        key: value
        for key, value in dict(row.payload).items()
        if key != "playbacks"
    }
    row.payload = {**v1, "schema_version": 1}
    await db_session.flush()

    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/publish")
    response = await client.get(
        f"/api/maps/{process_map.id}/playbacks?published=true"
    )

    assert response.status_code == 200
    assert response.json() == []


async def test_a_payload_from_the_future_is_refused(
    client, db_session, process_map
):
    """Misreading a newer payload would corrupt silently; refusing says how to fix it."""
    taken = await snapshot(client, process_map.id)
    row = await db_session.get(Snapshot, uuid.UUID(taken["id"]))
    row.payload = {**row.payload, "schema_version": 99}
    await db_session.flush()

    response = await client.post(
        f"/api/maps/{process_map.id}/snapshots/{taken['id']}/restore"
    )

    assert response.status_code == 409
    assert "upgrade the server" in response.json()["detail"].lower()


# ------------------------------------------------------------------ publish


async def test_a_viewer_sees_the_published_snapshot_not_the_wip(
    client, db_session, process_map
):
    nodes = await draw(client, process_map.id)
    await client.put(
        f"/api/maps/{process_map.id}/details/node/{nodes['pick']}",
        json={"properties": {"systems": ["SAP"]}},
    )
    taken = await snapshot(client, process_map.id)
    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/publish")

    # Editing goes on after publishing.
    version = await current_version(client, process_map.id)
    edited = canvas_payload(version)
    edited["nodes"][1]["label"] = "Renamed since publishing"
    await client.put(f"/api/maps/{process_map.id}/canvas", json=edited)

    await as_viewer(client, db_session)

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    labels = {node["label"] for node in canvas["nodes"]}
    assert "Pick stock" in labels and "Renamed since publishing" not in labels

    outline = (await client.get(f"/api/maps/{process_map.id}/discovery")).json()
    outline_labels = [
        activity["label"]
        for milestone in outline["milestones"]
        for activity in milestone["activities"]
    ]
    assert outline_labels == ["Pick stock"]

    document = (await client.get(f"/api/maps/{process_map.id}/documentation")).json()
    document_labels = [
        activity["label"]
        for milestone in document["milestones"]
        for activity in milestone["activities"]
    ]
    assert document_labels == ["Pick stock"]
    pick_doc = document["milestones"][0]["activities"][0]
    assert pick_doc["properties"]["systems"] == ["SAP"]

    mermaid = (await client.get(f"/api/maps/{process_map.id}/mermaid")).json()
    assert "Pick stock" in mermaid["mermaid"]
    assert "Renamed since publishing" not in mermaid["mermaid"]

    details = (
        await client.get(f"/api/maps/{process_map.id}/details/node/{nodes['pick']}")
    ).json()
    assert details["name"] == "Pick stock"
    assert details["properties"]["systems"] == ["SAP"]


async def test_an_editor_can_ask_for_the_published_view(client, process_map):
    await draw(client, process_map.id)
    taken = await snapshot(client, process_map.id)
    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/publish")

    version = await current_version(client, process_map.id)
    edited = canvas_payload(version)
    edited["nodes"][1]["label"] = "WIP rename"
    await client.put(f"/api/maps/{process_map.id}/canvas", json=edited)

    published = (
        await client.get(f"/api/maps/{process_map.id}/canvas?published=true")
    ).json()
    labels = {node["label"] for node in published["nodes"]}
    assert "Pick stock" in labels and "WIP rename" not in labels


async def test_asking_for_an_unpublished_published_view_is_a_404(
    client, process_map
):
    response = await client.get(f"/api/maps/{process_map.id}/canvas?published=true")

    assert response.status_code == 404
    assert "never been published" in response.json()["detail"]


async def test_unpublishing_takes_the_blueprint_out_of_viewers_sight(
    client, db_session, process_map
):
    taken = await snapshot(client, process_map.id)
    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/publish")
    await client.post(f"/api/maps/{process_map.id}/snapshots/unpublish")

    await as_viewer(client, db_session)

    assert (await client.get(f"/api/maps/{process_map.id}")).status_code == 404
    assert (await client.get("/api/maps")).json() == []


async def test_the_published_snapshot_cannot_be_deleted(client, process_map):
    taken = await snapshot(client, process_map.id)
    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/publish")

    response = await client.delete(
        f"/api/maps/{process_map.id}/snapshots/{taken['id']}"
    )

    assert response.status_code == 409
    assert "unpublish" in response.json()["detail"].lower()


async def test_an_unpublished_snapshot_deletes_cleanly(client, process_map):
    taken = await snapshot(client, process_map.id)

    response = await client.delete(
        f"/api/maps/{process_map.id}/snapshots/{taken['id']}"
    )

    assert response.status_code == 204
    assert (await client.get(f"/api/maps/{process_map.id}/snapshots")).json() == []


# ------------------------------------------------------------------ archive


async def test_archived_maps_are_hidden_unless_asked_for(client, process_map):
    await client.put(f"/api/maps/{process_map.id}", json={"status": "archived"})

    default = (await client.get("/api/maps")).json()
    assert all(m["id"] != str(process_map.id) for m in default)

    included = (await client.get("/api/maps?include_archived=true")).json()
    assert any(m["id"] == str(process_map.id) for m in included)


async def test_an_archived_blueprint_disappears_for_viewers_even_when_published(
    client, db_session, process_map
):
    taken = await snapshot(client, process_map.id)
    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/publish")
    await client.put(f"/api/maps/{process_map.id}", json={"status": "archived"})

    await as_viewer(client, db_session)

    assert (await client.get(f"/api/maps/{process_map.id}")).status_code == 404


# ------------------------------------------------------------------ history


async def test_a_multi_edit_session_reads_as_attributed_history(
    client, process_map
):
    nodes = await draw(client, process_map.id)
    await client.put(
        f"/api/maps/{process_map.id}/details/node/{nodes['pick']}",
        json={"properties": {"systems": ["SAP"]}},
    )
    await client.post(
        f"/api/maps/{process_map.id}/details/node/{nodes['pick']}/problems",
        json={"title": "Stock counts drift"},
    )
    await client.put(f"/api/maps/{process_map.id}", json={"name": "Renamed Map"})

    history = (await client.get(f"/api/maps/{process_map.id}/revisions")).json()

    assert history["total"] >= 4
    kinds = [event["change_type"] for event in history["events"]]
    assert "canvas.saved" in kinds
    assert "details.updated" in kinds
    assert "problem.added" in kinds
    assert "map.updated" in kinds
    # Attributed and timestamped, newest first.
    assert all(event["actor_label"] == "Kev" for event in history["events"])
    assert all(event["created_at"] for event in history["events"])
    stamps = [event["created_at"] for event in history["events"]]
    assert stamps == sorted(stamps, reverse=True)

    details_event = next(
        event for event in history["events"] if event["change_type"] == "details.updated"
    )
    assert details_event["target_label"] == "Pick stock"


async def test_viewers_do_not_see_the_working_copys_history(
    client, db_session, process_map
):
    taken = await snapshot(client, process_map.id)
    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/publish")

    await as_viewer(client, db_session)

    assert (
        await client.get(f"/api/maps/{process_map.id}/revisions")
    ).status_code == 403


async def test_archiving_and_unarchiving_are_recorded(client, process_map):
    await client.put(f"/api/maps/{process_map.id}", json={"status": "archived"})
    await client.put(f"/api/maps/{process_map.id}", json={"status": "draft"})

    history = (await client.get(f"/api/maps/{process_map.id}/revisions")).json()
    kinds = [event["change_type"] for event in history["events"]]
    assert "map.archived" in kinds
    assert "map.unarchived" in kinds
