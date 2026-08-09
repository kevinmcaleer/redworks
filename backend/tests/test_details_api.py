"""The Details dialog over HTTP, for all three kinds of element.

The acceptance criteria for #30 are mostly "and a milestone does this too", so
the tests that matter are the ones run against more than one target kind. Where
a test only uses a node, it is because the behaviour is about the node.
"""
import uuid

import pytest

from app.api.deps import SYSTEM_ORG_ID, SYSTEM_USER_ID
from app.config import get_settings
from app.models import Milestone, Node, Organization, ProcessMap, node_kinds, properties
from tests.conftest import requires_db

pytestmark = requires_db


@pytest.fixture(autouse=True)
def storage(tmp_path, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "attachments_path", str(tmp_path), raising=False)
    monkeypatch.setattr(settings, "attachments_quota_mb", 1, raising=False)
    monkeypatch.setattr(settings, "attachments_max_file_mb", 1, raising=False)
    return tmp_path


async def _node(db_session, map_id, label="Take the order", participant=None) -> Node:
    row = Node(
        id=uuid.uuid4(),
        map_id=map_id,
        kind=node_kinds.ACTIVITY,
        subtype=node_kinds.NORMAL,
        label=label,
        participant=participant,
        position_x=0,
        position_y=0,
    )
    db_session.add(row)
    await db_session.flush()
    return row


async def _milestone(db_session, map_id, name="Ordering") -> Milestone:
    row = Milestone(id=uuid.uuid4(), map_id=map_id, name=name, order_index=0)
    db_session.add(row)
    await db_session.flush()
    return row


def _url(map_id, kind, target_id) -> str:
    return f"/api/maps/{map_id}/details/{kind}/{target_id}"


# ---------------------------------------------------------- definitions


async def test_the_client_can_read_the_questions_rather_than_hardcode_them(client):
    response = await client.get("/api/property-definitions")

    assert response.status_code == 200
    keys = [definition["key"] for definition in response.json()]
    assert keys == [definition.key for definition in properties.DEFINITIONS]


# ------------------------------------------------------------- properties


async def test_properties_round_trip_on_an_activity(client, db_session, process_map):
    node = await _node(db_session, process_map.id)

    saved = await client.put(
        _url(process_map.id, properties.NODE, node.id),
        json={
            "properties": {
                properties.SYSTEMS: ["Salesforce", "SAP"],
                properties.COST: 42.5,
                properties.RISK: "high",
            }
        },
    )

    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["properties"][properties.SYSTEMS] == ["Salesforce", "SAP"]
    assert body["properties"][properties.COST] == 42.5

    read_back = await client.get(_url(process_map.id, properties.NODE, node.id))
    assert read_back.json()["properties"][properties.RISK] == "high"


async def test_cycle_time_is_work_plus_wait_and_survives_the_round_trip(
    client, db_session, process_map
):
    """The acceptance criterion, in one test."""
    node = await _node(db_session, process_map.id)

    saved = await client.put(
        _url(process_map.id, properties.NODE, node.id),
        json={"properties": {properties.WORK_TIME: 15, properties.WAIT_TIME: 2880}},
    )

    assert saved.json()["cycle_time"] == 2895
    read_back = await client.get(_url(process_map.id, properties.NODE, node.id))
    assert read_back.json()["cycle_time"] == 2895
    assert read_back.json()["properties"][properties.WORK_TIME] == 15


async def test_a_milestone_carries_the_same_documentation_as_an_activity(
    client, db_session, process_map
):
    """Properties, documentation, a problem and an attachment — the criterion."""
    milestone = await _milestone(db_session, process_map.id)
    url = _url(process_map.id, properties.MILESTONE, milestone.id)

    await client.put(
        url,
        json={
            "properties": {properties.BUSINESS_OWNERS: ["Sales"]},
            "documentation": "Everything queues here.",
        },
    )
    await client.post(
        f"{url}/problems",
        json={"title": "Orders sit for days", "severity": "high", "frequency": "constant"},
    )
    await client.post(
        f"{url}/links", json={"name": "Stage SLA", "url": "https://example.com/sla"}
    )

    body = (await client.get(url)).json()
    assert body["name"] == "Ordering"
    assert body["properties"][properties.BUSINESS_OWNERS] == ["Sales"]
    assert body["documentation"] == "Everything queues here."
    assert body["problems"][0]["severity"] == "high"
    assert body["attachments"][0]["name"] == "Stage SLA"


async def test_a_process_carries_details_too(client, process_map):
    url = _url(process_map.id, properties.MAP, process_map.id)

    await client.put(
        url, json={"properties": {properties.CUSTOMERS: ["Retail"]}, "documentation": "# How this works"}
    )

    body = (await client.get(url)).json()
    assert body["properties"][properties.CUSTOMERS] == ["Retail"]
    assert body["documentation"] == "# How this works"


async def test_saving_one_tab_does_not_empty_the_others(client, db_session, process_map):
    node = await _node(db_session, process_map.id)
    url = _url(process_map.id, properties.NODE, node.id)
    await client.put(url, json={"documentation": "Long explanation."})

    await client.put(url, json={"properties": {properties.COST: 5}})

    body = (await client.get(url)).json()
    assert body["documentation"] == "Long explanation."
    assert body["properties"][properties.COST] == 5


async def test_documentation_can_be_cleared_on_purpose(client, db_session, process_map):
    node = await _node(db_session, process_map.id)
    url = _url(process_map.id, properties.NODE, node.id)
    await client.put(url, json={"documentation": "Long explanation."})

    await client.put(url, json={"documentation": None})

    assert (await client.get(url)).json()["documentation"] is None


# ------------------------------------------------------------ participant


async def test_participant_reads_as_a_property_after_the_migration(
    client, db_session, process_map
):
    node = await _node(db_session, process_map.id, participant="Warehouse")

    body = (await client.get(_url(process_map.id, properties.NODE, node.id))).json()

    assert body["properties"][properties.PARTICIPANTS] == ["Warehouse"]


async def test_answering_participants_still_drives_the_lane(
    client, db_session, process_map
):
    """The lane coupling and the property cannot disagree: one store."""
    node = await _node(db_session, process_map.id, participant="Warehouse")

    await client.put(
        _url(process_map.id, properties.NODE, node.id),
        json={"properties": {properties.PARTICIPANTS: ["Finance"]}},
    )

    nodes = (await client.get(f"/api/maps/{process_map.id}/nodes")).json()
    assert next(n for n in nodes if n["id"] == str(node.id))["participant"] == "Finance"


# --------------------------------------------------------------- problems


async def test_a_problem_is_recorded_with_severity_and_frequency(
    client, db_session, process_map
):
    node = await _node(db_session, process_map.id)
    url = _url(process_map.id, properties.NODE, node.id)

    created = await client.post(
        f"{url}/problems",
        json={
            "title": "The form is rejected half the time",
            "description": "Nobody knows which field.",
            "severity": "high",
            "frequency": "frequent",
        },
    )

    assert created.status_code == 201, created.text
    body = (await client.get(url)).json()
    assert body["problems"][0]["title"] == "The form is rejected half the time"
    assert body["problems"][0]["severity"] == "high"
    assert body["problems"][0]["frequency"] == "frequent"


async def test_a_severity_nobody_defined_is_dropped_rather_than_stored(
    client, db_session, process_map
):
    """"Quite bad" would sort as its own category forever."""
    node = await _node(db_session, process_map.id)
    url = _url(process_map.id, properties.NODE, node.id)

    await client.post(f"{url}/problems", json={"title": "Slow", "severity": "quite bad"})

    body = (await client.get(url)).json()
    assert body["problems"][0]["severity"] is None
    assert body["problems"][0]["title"] == "Slow", "the problem is still recorded"


async def test_a_problem_marks_the_element_on_the_canvas(
    client, db_session, process_map
):
    node = await _node(db_session, process_map.id)
    await client.post(
        _url(process_map.id, properties.NODE, node.id) + "/problems",
        json={"title": "Slow", "severity": "medium"},
    )

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()

    marked = next(n for n in canvas["nodes"] if n["id"] == str(node.id))
    assert marked["problem_count"] == 1


async def test_a_problem_can_be_updated_and_removed(client, db_session, process_map):
    node = await _node(db_session, process_map.id)
    url = _url(process_map.id, properties.NODE, node.id)
    problem_id = (
        await client.post(f"{url}/problems", json={"title": "Slow"})
    ).json()["id"]

    updated = await client.put(
        f"/api/maps/{process_map.id}/problems/{problem_id}",
        json={"severity": "critical", "status": "resolved"},
    )
    assert updated.json()["severity"] == "critical"

    removed = await client.delete(f"/api/maps/{process_map.id}/problems/{problem_id}")
    assert removed.status_code == 204
    assert (await client.get(url)).json()["problems"] == []


# ------------------------------------------------------------ attachments


async def test_a_file_is_uploaded_listed_and_downloadable(
    client, db_session, process_map
):
    node = await _node(db_session, process_map.id)
    url = _url(process_map.id, properties.NODE, node.id)

    uploaded = await client.post(
        f"{url}/attachments",
        files={"file": ("form.pdf", b"a form", "application/pdf")},
    )

    assert uploaded.status_code == 201, uploaded.text
    attachment_id = uploaded.json()["id"]
    assert (await client.get(url)).json()["attachments"][0]["name"] == "form.pdf"

    content = await client.get(
        f"/api/maps/{process_map.id}/attachments/{attachment_id}/content"
    )
    assert content.status_code == 200
    assert content.content == b"a form"


async def test_an_embedded_image_is_recorded_as_an_attachment(
    client, db_session, process_map
):
    """The issue asks for images in the documentation to be double-recorded."""
    node = await _node(db_session, process_map.id)
    url = _url(process_map.id, properties.NODE, node.id)

    uploaded = await client.post(
        f"{url}/attachments",
        files={"file": ("screenshot.png", b"png bytes", "image/png")},
        data={"embedded": "true"},
    )
    assert uploaded.json()["embedded"] is True

    body = (await client.get(url)).json()
    assert body["attachments"][0]["embedded"] is True


async def test_an_organisation_at_quota_gets_a_clean_rejection(
    client, db_session, process_map
):
    node = await _node(db_session, process_map.id)
    url = _url(process_map.id, properties.NODE, node.id)
    await client.post(
        f"{url}/attachments",
        files={"file": ("big.bin", b"x" * (1024 * 1024 - 100), "application/octet-stream")},
    )

    refused = await client.post(
        f"{url}/attachments",
        files={"file": ("another.bin", b"x" * 500, "application/octet-stream")},
    )

    assert refused.status_code == 413
    assert "quota" in refused.json()["detail"]
    assert (await client.get(url)).json()["attachments"][0]["name"] == "big.bin"


async def test_the_quota_endpoint_says_how_much_room_is_left(client, process_map):
    room = await client.get(f"/api/maps/{process_map.id}/attachments/quota")

    assert room.status_code == 200
    assert room.json()["limit_bytes"] == 1024 * 1024
    assert room.json()["remaining_bytes"] == 1024 * 1024


async def test_a_link_needs_no_disk(client, db_session, process_map):
    node = await _node(db_session, process_map.id)
    url = _url(process_map.id, properties.NODE, node.id)

    await client.post(
        f"{url}/links", json={"name": "The policy", "url": "https://example.com/policy"}
    )

    body = (await client.get(url)).json()
    assert body["attachments"][0]["url"] == "https://example.com/policy"
    room = (await client.get(f"/api/maps/{process_map.id}/attachments/quota")).json()
    assert room["used_bytes"] == 0


async def test_an_attachment_can_be_removed(client, db_session, process_map):
    node = await _node(db_session, process_map.id)
    url = _url(process_map.id, properties.NODE, node.id)
    attachment_id = (
        await client.post(f"{url}/links", json={"name": "x", "url": "https://example.com"})
    ).json()["id"]

    removed = await client.delete(
        f"/api/maps/{process_map.id}/attachments/{attachment_id}"
    )

    assert removed.status_code == 204
    assert (await client.get(url)).json()["attachments"] == []


# ------------------------------------------------------------- refusals


async def test_an_element_on_another_map_is_not_reachable_through_this_one(
    client, db_session, process_map
):
    """The target id alone must not be enough to read someone else's map."""
    other = ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=SYSTEM_USER_ID,
        name="Somewhere else",
    )
    db_session.add(other)
    await db_session.flush()
    stranger = await _node(db_session, other.id)

    response = await client.get(_url(process_map.id, properties.NODE, stranger.id))

    assert response.status_code == 404


async def test_an_unknown_target_kind_is_refused(client, process_map):
    response = await client.get(_url(process_map.id, "swimlane", uuid.uuid4()))

    assert response.status_code == 404


async def test_a_map_in_another_organisation_is_not_reachable(client, db_session):
    other_org = Organization(id=uuid.uuid4(), name="Other", slug="other-details")
    db_session.add(other_org)
    await db_session.flush()
    hidden = ProcessMap(
        id=uuid.uuid4(),
        organization_id=other_org.id,
        created_by=SYSTEM_USER_ID,
        name="Hidden",
    )
    db_session.add(hidden)
    await db_session.flush()

    response = await client.get(_url(hidden.id, properties.MAP, hidden.id))

    assert response.status_code == 404
