"""Working in one of several organizations."""
import uuid

from app.models import Organization, OrganizationMember, ProcessMap, roles
from tests.conftest import SYSTEM_ORG_ID, requires_db

pytestmark = requires_db


async def _second_organization(db_session, user, role=roles.EDITOR) -> Organization:
    organization = Organization(id=uuid.uuid4(), name="Brightwater", slug="brightwater")
    db_session.add(organization)
    await db_session.flush()
    db_session.add(
        OrganizationMember(
            id=uuid.uuid4(), organization_id=organization.id, user_id=user.id, role=role
        )
    )
    await db_session.flush()
    return organization


async def _switch(client, organization_id):
    return await client.post(
        "/api/organizations/switch", json={"organization_id": str(organization_id)}
    )


async def test_the_earliest_membership_is_used_until_one_is_chosen(client, db_session, user):
    await _second_organization(db_session, user)

    mine = (await client.get("/api/organizations")).json()

    assert [(o["name"], o["is_current"]) for o in mine] == [
        ("Brightwater", False), ("Default Organization", True),
    ]


async def test_switching_changes_what_every_request_sees(client, db_session, user, process_map):
    other = await _second_organization(db_session, user, role=roles.VIEWER)

    assert (await _switch(client, other.id)).status_code == 204

    me = (await client.get("/api/auth/me")).json()
    assert (me["organization_name"], me["role"], me["is_admin"]) == (
        "Brightwater", "viewer", False,
    )
    assert (await client.get("/api/maps")).json() == []
    assert (await client.get(f"/api/maps/{process_map.id}")).status_code == 404


async def test_nobody_can_switch_to_an_organization_they_are_not_in(client, db_session):
    stranger = Organization(id=uuid.uuid4(), name="Stranger", slug="stranger")
    db_session.add(stranger)
    await db_session.flush()

    assert (await _switch(client, stranger.id)).status_code == 404


async def test_leaving_the_current_organization_falls_back(client, db_session, user):
    other = await _second_organization(db_session, user)
    await _switch(client, other.id)
    member = await db_session.get(OrganizationMember, (await _membership_id(db_session, other)))
    await db_session.delete(member)
    await db_session.flush()

    me = (await client.get("/api/auth/me")).json()

    assert me["organization_id"] == str(SYSTEM_ORG_ID)


async def _membership_id(db_session, organization):
    from sqlalchemy import select

    return await db_session.scalar(
        select(OrganizationMember.id).where(
            OrganizationMember.organization_id == organization.id
        )
    )


async def test_creating_an_organization_makes_you_its_admin_and_opens_it(client, db_session):
    created = await client.post("/api/organizations", json={"name": " Acme Foods "})

    assert created.status_code == 201
    me = (await client.get("/api/auth/me")).json()
    assert (me["organization_name"], me["is_admin"]) == ("Acme Foods", True)
    new_map = await client.post("/api/maps", json={"name": "Demand planning"})
    row = await db_session.get(ProcessMap, uuid.UUID(new_map.json()["id"]))
    assert str(row.organization_id) == created.json()["id"]


async def test_an_organization_needs_a_name(client):
    assert (await client.post("/api/organizations", json={"name": "  "})).status_code == 422
