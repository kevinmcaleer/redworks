"""Organization roles: who may do what, and who may not."""
import uuid

import pytest

from app.api.deps import SYSTEM_ORG_ID
from app.models import Organization, ProcessMap, roles
from tests.conftest import authenticate, make_user, requires_db

pytestmark = requires_db


# --------------------------------------------------------------- pure logic


def test_editor_outranks_contributor_outranks_viewer():
    assert roles.allows(roles.EDITOR, roles.CONTRIBUTOR)
    assert roles.allows(roles.CONTRIBUTOR, roles.VIEWER)
    assert not roles.allows(roles.VIEWER, roles.CONTRIBUTOR)
    assert not roles.allows(roles.CONTRIBUTOR, roles.EDITOR)


def test_a_role_satisfies_itself():
    for role in roles.ROLES:
        assert roles.allows(role, role)


def test_an_unknown_role_grants_nothing():
    """Fail closed: a value the code does not recognise must not pass."""
    assert not roles.allows("owner", roles.VIEWER)
    assert not roles.allows("", roles.VIEWER)
    assert roles.rank("nonsense") == -1


def test_every_role_is_described():
    assert set(roles.DESCRIPTIONS) == set(roles.ROLES)


@pytest.mark.parametrize("role", roles.ROLES)
def test_valid_roles_are_recognised(role):
    assert roles.is_valid(role)


# ------------------------------------------------------------------ viewers


async def viewer_client(anon_client, db_session):
    user = await make_user(
        db_session,
        email="viewer@example.com",
        role=roles.VIEWER,
        is_admin=False,
    )
    await authenticate(anon_client, db_session, user)
    return anon_client


async def test_a_viewer_sees_only_published_maps(
    anon_client, db_session, process_map
):
    """A never-published blueprint does not exist for a viewer (Roadmap 12)."""
    client = await viewer_client(anon_client, db_session)
    assert (await client.get("/api/maps")).json() == []

    from tests.conftest import publish_map

    await publish_map(db_session, process_map)

    response = await client.get("/api/maps")
    assert any(m["name"] == "Test Map" for m in response.json())


async def test_a_viewer_can_read_a_published_canvas(
    anon_client, db_session, process_map
):
    from tests.conftest import publish_map

    await publish_map(db_session, process_map)
    client = await viewer_client(anon_client, db_session)

    assert (await client.get(f"/api/maps/{process_map.id}/canvas")).status_code == 200


async def test_an_unpublished_map_is_invisible_to_a_viewer(
    anon_client, db_session, process_map
):
    client = await viewer_client(anon_client, db_session)

    assert (await client.get(f"/api/maps/{process_map.id}")).status_code == 404
    assert (await client.get(f"/api/maps/{process_map.id}/canvas")).status_code == 404


async def test_a_viewer_cannot_create_a_map(anon_client, db_session):
    client = await viewer_client(anon_client, db_session)

    response = await client.post("/api/maps", json={"name": "Nope"})

    assert response.status_code == 403
    assert "viewer" in response.json()["detail"].lower()


async def test_a_viewer_cannot_change_a_map(anon_client, db_session, process_map):
    from tests.conftest import publish_map

    await publish_map(db_session, process_map)
    client = await viewer_client(anon_client, db_session)

    response = await client.put(
        f"/api/maps/{process_map.id}", json={"name": "Renamed"}
    )

    assert response.status_code == 403


async def test_a_viewer_cannot_delete_a_map(anon_client, db_session, process_map):
    from tests.conftest import publish_map

    await publish_map(db_session, process_map)
    client = await viewer_client(anon_client, db_session)

    assert (await client.delete(f"/api/maps/{process_map.id}")).status_code == 403


async def test_a_viewer_cannot_save_a_canvas(anon_client, db_session, process_map):
    from tests.conftest import publish_map

    await publish_map(db_session, process_map)
    client = await viewer_client(anon_client, db_session)

    response = await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={"version": 1, "swimlanes": [], "nodes": [], "edges": []},
    )

    assert response.status_code == 403


@pytest.mark.parametrize("collection", ["nodes", "edges", "swimlanes"])
async def test_a_viewer_cannot_add_elements(
    anon_client, db_session, process_map, collection
):
    from tests.conftest import publish_map

    await publish_map(db_session, process_map)
    client = await viewer_client(anon_client, db_session)
    payloads = {
        "nodes": {"kind": "activity", "subtype": "normal", "position_x": 0, "position_y": 0},
        "edges": {"source_node_id": str(uuid.uuid4()), "target_node_id": str(uuid.uuid4())},
        "swimlanes": {"name": "Lane"},
    }

    response = await client.post(
        f"/api/maps/{process_map.id}/{collection}", json=payloads[collection]
    )

    assert response.status_code == 403


async def test_a_refused_write_leaves_the_map_untouched(
    anon_client, db_session, process_map
):
    from tests.conftest import publish_map

    await publish_map(db_session, process_map)
    client = await viewer_client(anon_client, db_session)

    await client.put(f"/api/maps/{process_map.id}", json={"name": "Renamed"})

    fresh = await client.get(f"/api/maps/{process_map.id}")
    assert fresh.json()["name"] == "Test Map"


# ------------------------------------------------------------ contributors


async def test_a_contributor_can_read_but_not_edit_the_diagram(
    anon_client, db_session, process_map
):
    """The comment and property tier arrives with Roadmap 10/15; until then a
    contributor is deliberately no more capable than a viewer on the canvas."""
    user = await make_user(
        db_session,
        email="contributor@example.com",
        role=roles.CONTRIBUTOR,
        is_admin=False,
    )
    await authenticate(anon_client, db_session, user)

    assert (await anon_client.get("/api/maps")).status_code == 200
    assert (
        await anon_client.post("/api/maps", json={"name": "Nope"})
    ).status_code == 403


# ---------------------------------------------------------------- editors


async def test_an_editor_can_write(anon_client, db_session):
    user = await make_user(db_session, email="editor@example.com", role=roles.EDITOR)
    await authenticate(anon_client, db_session, user)

    response = await anon_client.post("/api/maps", json={"name": "Allowed"})

    assert response.status_code == 201


# -------------------------------------------------------------- cross-org


async def test_a_user_cannot_read_another_organizations_map(
    anon_client, db_session
):
    other_org = Organization(id=uuid.uuid4(), name="Theirs", slug="theirs")
    db_session.add(other_org)
    await db_session.flush()
    outsider = await make_user(db_session, email="outsider@example.com")
    foreign = ProcessMap(
        id=uuid.uuid4(),
        organization_id=other_org.id,
        created_by=outsider.id,
        name="Not yours",
    )
    db_session.add(foreign)
    await db_session.flush()

    member = await make_user(db_session, email="member@example.com")
    await authenticate(anon_client, db_session, member)

    # 404 rather than 403: an id's existence is not confirmed to someone who
    # cannot see it.
    assert (await anon_client.get(f"/api/maps/{foreign.id}")).status_code == 404


async def test_a_user_cannot_write_to_another_organizations_map(
    anon_client, db_session
):
    other_org = Organization(id=uuid.uuid4(), name="Theirs", slug="theirs-2")
    db_session.add(other_org)
    await db_session.flush()
    outsider = await make_user(db_session, email="outsider2@example.com")
    foreign = ProcessMap(
        id=uuid.uuid4(),
        organization_id=other_org.id,
        created_by=outsider.id,
        name="Not yours",
    )
    db_session.add(foreign)
    await db_session.flush()

    member = await make_user(db_session, email="member2@example.com")
    await authenticate(anon_client, db_session, member)

    response = await anon_client.put(
        f"/api/maps/{foreign.id}", json={"name": "Mine now"}
    )

    assert response.status_code == 404


async def test_a_new_map_belongs_to_the_callers_organization(
    anon_client, db_session
):
    user = await make_user(db_session, email="scoped@example.com")
    await authenticate(anon_client, db_session, user)

    created = await anon_client.post("/api/maps", json={"name": "Scoped"})

    assert created.json()["organization_id"] == str(SYSTEM_ORG_ID)


async def test_an_account_with_no_organization_is_refused(anon_client, db_session):
    """Registration always creates one, so this means data made out of band."""
    stray = await make_user(
        db_session, email="stray@example.com", organization_id=None
    )
    await authenticate(anon_client, db_session, stray)

    response = await anon_client.get("/api/maps")

    assert response.status_code == 403
    assert "organization" in response.json()["detail"].lower()
