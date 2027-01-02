import uuid

import pytest

from app.api.deps import SYSTEM_ORG_ID, SYSTEM_USER_ID
from app.models import Organization, ProcessMap
from tests.conftest import requires_db

pytestmark = requires_db


async def test_create_map_returns_201_and_owner(client, user):
    response = await client.post(
        "/api/maps", json={"name": "Onboarding", "description": "New starters"}
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["name"] == "Onboarding"
    assert body["organization_id"] == str(SYSTEM_ORG_ID)
    assert body["created_by"] == str(user.id), "the signed-in user owns it"
    assert body["version"] == 1
    assert body["status"] == "draft"


async def test_create_map_rejects_empty_name(client):
    response = await client.post("/api/maps", json={"name": ""})

    assert response.status_code == 422


async def test_a_placeholder_name_in_use_is_numbered(client):
    """What "+ Process" sends: starting a second one must not fail."""
    names = []
    for _ in range(3):
        response = await client.post(
            "/api/maps", json={"name": "Untitled process", "number_if_taken": True}
        )
        assert response.status_code == 201, response.text
        names.append(response.json()["name"])

    assert names == ["Untitled process", "Untitled process 2", "Untitled process 3"]


async def test_a_long_placeholder_name_leaves_room_for_its_number(client):
    body = {"name": "x" * 255, "number_if_taken": True}
    await client.post("/api/maps", json=body)

    assert (await client.post("/api/maps", json=body)).status_code == 201


async def test_creating_with_a_name_in_use_is_refused_with_the_reason(
    client, process_map
):
    response = await client.post("/api/maps", json={"name": process_map.name})

    assert response.status_code == 409
    assert "already has that name" in response.json()["detail"]


async def test_renaming_to_a_name_in_use_is_refused_with_the_reason(
    client, process_map
):
    other = (await client.post("/api/maps", json={"name": "Invoicing"})).json()

    response = await client.put(
        f"/api/maps/{other['id']}", json={"name": "Test Map"}
    )

    assert response.status_code == 409
    assert "already has that name" in response.json()["detail"]


async def test_list_maps_returns_own_org_only(client, db_session, process_map):
    other_org = Organization(id=uuid.uuid4(), name="Other", slug="other")
    db_session.add(other_org)
    await db_session.flush()
    db_session.add(
        ProcessMap(
            id=uuid.uuid4(),
            organization_id=other_org.id,
            created_by=SYSTEM_USER_ID,
            name="Hidden Map",
        )
    )
    await db_session.flush()

    response = await client.get("/api/maps")

    assert response.status_code == 200
    names = [m["name"] for m in response.json()]
    assert "Test Map" in names
    assert "Hidden Map" not in names


async def test_get_map(client, process_map):
    response = await client.get(f"/api/maps/{process_map.id}")

    assert response.status_code == 200
    assert response.json()["id"] == str(process_map.id)


async def test_get_map_unknown_id_404s(client):
    response = await client.get(f"/api/maps/{uuid.uuid4()}")

    assert response.status_code == 404


async def test_get_map_from_another_org_404s(client, db_session):
    """Cross-org reads must not confirm that an id exists."""
    other_org = Organization(id=uuid.uuid4(), name="Other", slug="other-org")
    db_session.add(other_org)
    await db_session.flush()
    foreign = ProcessMap(
        id=uuid.uuid4(),
        organization_id=other_org.id,
        created_by=SYSTEM_USER_ID,
        name="Foreign",
    )
    db_session.add(foreign)
    await db_session.flush()

    response = await client.get(f"/api/maps/{foreign.id}")

    assert response.status_code == 404


async def test_update_map_changes_only_supplied_fields(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}", json={"name": "Renamed"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Renamed"
    assert body["description"] == "fixture", "unsupplied field was overwritten"


async def test_update_map_status(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}", json={"status": "published"}
    )

    assert response.status_code == 200
    assert response.json()["status"] == "published"


async def test_update_map_rejects_unknown_status(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}", json={"status": "nonsense"}
    )

    assert response.status_code == 422


async def test_delete_map(client, process_map):
    response = await client.delete(f"/api/maps/{process_map.id}")

    assert response.status_code == 204
    assert (await client.get(f"/api/maps/{process_map.id}")).status_code == 404


async def test_delete_map_is_committed_before_it_answers(process_map, db_session):
    """Or the page's next read could still find the process.

    Called directly: the test client commits for every endpoint.
    """
    from app.api.process_maps import delete_map

    await delete_map(process_map, db_session)

    assert not db_session.in_transaction()


async def test_delete_map_removes_its_canvas(client, process_map, db_session):
    from sqlalchemy import func, select

    from app.models import Node

    await client.post(
        f"/api/maps/{process_map.id}/nodes",
        json={"kind": "activity", "subtype": "normal", "label": "A", "position_x": 0, "position_y": 0},
    )

    await client.delete(f"/api/maps/{process_map.id}")

    remaining = await db_session.scalar(
        select(func.count()).select_from(Node).where(Node.map_id == process_map.id)
    )
    assert remaining == 0


async def test_delete_unknown_map_404s(client):
    response = await client.delete(f"/api/maps/{uuid.uuid4()}")

    assert response.status_code == 404


@pytest.mark.parametrize(
    "path,expected", [("/api/maps", 200), ("/api/maps/", 404)]
)
async def test_collection_route_never_redirects(client, path, expected):
    """Issue #15 — one canonical URL per route, no 307s in either direction."""
    response = await client.get(path)

    assert response.status_code == expected
    assert response.status_code != 307
