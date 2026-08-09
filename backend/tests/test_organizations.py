"""Organization membership, role changes and invitations."""
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select

from app.api.deps import SYSTEM_ORG_ID
from app.config import get_settings
from app.models import Invitation, Organization, roles
from app.models.membership import OrganizationMember
from app.services import organizations as org_service
from app.services import security
from tests.conftest import authenticate, make_user, requires_db

pytestmark = requires_db

settings = get_settings()


async def as_member(anon_client, db_session, **kwargs):
    """Sign in as a member of the seeded organization with the given role."""
    user = await make_user(db_session, **kwargs)
    await authenticate(anon_client, db_session, user)
    return user


# ------------------------------------------------------------ organization


async def test_a_member_can_read_their_organization(client):
    response = await client.get("/api/organizations/current")

    assert response.status_code == 200
    assert response.json()["id"] == str(SYSTEM_ORG_ID)


async def test_an_admin_can_rename_the_organization(client):
    response = await client.put(
        "/api/organizations/current", json={"name": "Redworks Ltd"}
    )

    assert response.status_code == 200
    assert response.json()["name"] == "Redworks Ltd"


async def test_a_non_admin_cannot_rename_the_organization(anon_client, db_session):
    await as_member(anon_client, db_session, email="plain@example.com", is_admin=False)

    response = await anon_client.put(
        "/api/organizations/current", json={"name": "Mine now"}
    )

    assert response.status_code == 403
    assert "administrator" in response.json()["detail"].lower()


async def test_reading_an_organization_needs_a_session(anon_client):
    assert (await anon_client.get("/api/organizations/current")).status_code == 401


# ----------------------------------------------------------------- members


async def test_any_member_can_list_members(anon_client, db_session):
    await make_user(db_session, email="colleague@example.com", role=roles.VIEWER)
    await as_member(anon_client, db_session, email="plain@example.com", is_admin=False)

    response = await anon_client.get("/api/organizations/current/members")

    assert response.status_code == 200
    emails = {m["email"] for m in response.json()}
    assert {"colleague@example.com", "plain@example.com"} <= emails


async def test_the_member_list_carries_what_an_admin_needs(client, user):
    response = await client.get("/api/organizations/current/members")

    me = next(m for m in response.json() if m["user_id"] == str(user.id))
    assert me["role"] == roles.EDITOR
    assert me["is_admin"] is True
    assert me["is_active"] is True
    assert me["email_verified"] is True


async def test_an_admin_can_change_a_role(client, db_session):
    target = await make_user(
        db_session, email="target@example.com", role=roles.EDITOR, is_admin=False
    )

    response = await client.put(
        f"/api/organizations/current/members/{target.id}",
        json={"role": roles.VIEWER},
    )

    assert response.status_code == 200
    assert response.json()["role"] == roles.VIEWER


async def test_a_role_change_takes_effect_on_the_next_request(
    anon_client, db_session, process_map
):
    """The point of the admin page: a demotion is not advisory."""
    from tests.conftest import publish_map

    # Published, so the demoted viewer can still see the map — the refusal
    # under test is the role, not Roadmap 12's invisibility rule.
    await publish_map(db_session, process_map)
    admin = await make_user(db_session, email="admin@example.com")
    target = await make_user(
        db_session, email="demoted@example.com", role=roles.EDITOR, is_admin=False
    )

    # The target can write to begin with.
    await authenticate(anon_client, db_session, target)
    assert (
        await anon_client.put(f"/api/maps/{process_map.id}", json={"name": "One"})
    ).status_code == 200

    # An admin demotes them.
    await authenticate(anon_client, db_session, admin)
    await anon_client.put(
        f"/api/organizations/current/members/{target.id}", json={"role": roles.VIEWER}
    )

    # Their very next write is refused — no new sign-in needed.
    await authenticate(anon_client, db_session, target)
    assert (
        await anon_client.put(f"/api/maps/{process_map.id}", json={"name": "Two"})
    ).status_code == 403


async def test_deactivating_a_member_stops_them_signing_in(
    anon_client, db_session
):
    admin = await make_user(db_session, email="admin@example.com")
    target = await make_user(
        db_session, email="target@example.com", is_admin=False
    )

    await authenticate(anon_client, db_session, admin)
    response = await anon_client.put(
        f"/api/organizations/current/members/{target.id}", json={"is_active": False}
    )

    assert response.status_code == 200
    assert response.json()["is_active"] is False

    signin = await anon_client.post(
        "/api/auth/login",
        json={"email": target.email, "password": "correct horse battery"},
    )
    assert signin.status_code == 401


async def test_a_non_admin_cannot_change_a_role(anon_client, db_session):
    target = await make_user(db_session, email="target@example.com", is_admin=False)
    await as_member(anon_client, db_session, email="plain@example.com", is_admin=False)

    response = await anon_client.put(
        f"/api/organizations/current/members/{target.id}",
        json={"role": roles.VIEWER},
    )

    assert response.status_code == 403


async def test_an_unknown_role_is_refused(client, db_session):
    target = await make_user(db_session, email="target@example.com", is_admin=False)

    response = await client.put(
        f"/api/organizations/current/members/{target.id}", json={"role": "owner"}
    )

    assert response.status_code == 422


async def sole_admin_of_a_fresh_org(anon_client, db_session):
    """The seeded organization has two admins; this one has exactly one."""
    org = Organization(id=uuid.uuid4(), name="Solo", slug="solo")
    db_session.add(org)
    await db_session.flush()
    admin = await make_user(
        db_session, email="solo-admin@example.com", organization_id=org.id
    )
    await authenticate(anon_client, db_session, admin)
    return admin


async def test_the_last_admin_cannot_be_demoted(anon_client, db_session):
    """Otherwise nobody can ever administer the organization again."""
    admin = await sole_admin_of_a_fresh_org(anon_client, db_session)

    response = await anon_client.put(
        f"/api/organizations/current/members/{admin.id}", json={"is_admin": False}
    )

    assert response.status_code == 409
    assert "only administrator" in response.json()["detail"].lower()


async def test_the_last_admin_cannot_be_deactivated(anon_client, db_session):
    admin = await sole_admin_of_a_fresh_org(anon_client, db_session)

    response = await anon_client.put(
        f"/api/organizations/current/members/{admin.id}", json={"is_active": False}
    )

    assert response.status_code == 409


async def test_the_last_admin_cannot_be_removed(anon_client, db_session):
    admin = await sole_admin_of_a_fresh_org(anon_client, db_session)

    response = await anon_client.delete(
        f"/api/organizations/current/members/{admin.id}"
    )

    assert response.status_code == 409


async def test_an_admin_can_be_demoted_once_another_exists(client, db_session, user):
    """The seeded organization already has a second admin, so this succeeds."""
    response = await client.put(
        f"/api/organizations/current/members/{user.id}", json={"is_admin": False}
    )

    assert response.status_code == 200
    assert response.json()["is_admin"] is False


async def test_removing_a_member_leaves_their_account(client, db_session):
    target = await make_user(db_session, email="target@example.com", is_admin=False)

    response = await client.delete(
        f"/api/organizations/current/members/{target.id}"
    )

    assert response.status_code == 204
    assert await db_session.get(type(target), target.id) is not None
    gone = await db_session.scalar(
        select(OrganizationMember).where(OrganizationMember.user_id == target.id)
    )
    assert gone is None


async def test_changing_someone_in_another_organization_404s(client, db_session):
    other = Organization(id=uuid.uuid4(), name="Theirs", slug="theirs")
    db_session.add(other)
    await db_session.flush()
    outsider = await make_user(
        db_session, email="outsider@example.com", organization_id=other.id
    )

    response = await client.put(
        f"/api/organizations/current/members/{outsider.id}",
        json={"role": roles.VIEWER},
    )

    assert response.status_code == 404


# ------------------------------------------------------------- invitations


async def test_an_admin_can_invite(client):
    response = await client.post(
        "/api/organizations/current/invitations",
        json={"email": "new@example.com", "role": roles.VIEWER},
    )

    assert response.status_code == 201
    body = response.json()
    assert body["email"] == "new@example.com"
    assert body["role"] == roles.VIEWER
    assert body["status"] == "pending"


async def test_an_invitation_is_emailed(client, monkeypatch):
    sent = {}

    def capture(to, token, organization_name, inviter):
        sent.update(to=to, token=token, org=organization_name)
        return True

    from app.services import mail

    monkeypatch.setattr(mail, "send_invitation_email", capture)

    await client.post(
        "/api/organizations/current/invitations", json={"email": "new@example.com"}
    )

    assert sent["to"] == "new@example.com"
    assert sent["token"]


async def test_only_the_hash_of_an_invitation_token_is_stored(client, db_session):
    await client.post(
        "/api/organizations/current/invitations", json={"email": "new@example.com"}
    )

    invitation = await db_session.scalar(select(Invitation))
    assert len(invitation.token_hash) == 64
    assert invitation.token_hash.isalnum()


async def test_a_non_admin_cannot_invite(anon_client, db_session):
    await as_member(anon_client, db_session, email="plain@example.com", is_admin=False)

    response = await anon_client.post(
        "/api/organizations/current/invitations", json={"email": "new@example.com"}
    )

    assert response.status_code == 403


async def test_inviting_an_existing_member_is_refused(client, db_session):
    await make_user(db_session, email="already@example.com", is_admin=False)

    response = await client.post(
        "/api/organizations/current/invitations", json={"email": "already@example.com"}
    )

    assert response.status_code == 409


async def test_a_new_invitation_supersedes_the_previous_one(client, db_session):
    """Only the most recent link should work."""
    await client.post(
        "/api/organizations/current/invitations", json={"email": "new@example.com"}
    )
    await client.post(
        "/api/organizations/current/invitations", json={"email": "new@example.com"}
    )

    rows = (await db_session.scalars(select(Invitation))).all()
    assert len(rows) == 2
    assert sum(1 for r in rows if r.is_pending(security.now())) == 1


async def test_an_admin_sees_pending_invitations(client):
    await client.post(
        "/api/organizations/current/invitations", json={"email": "new@example.com"}
    )

    response = await client.get("/api/organizations/current/invitations")

    assert response.status_code == 200
    assert [i["email"] for i in response.json()] == ["new@example.com"]


async def test_an_admin_can_revoke_an_invitation(client, db_session):
    created = await client.post(
        "/api/organizations/current/invitations", json={"email": "new@example.com"}
    )
    invitation_id = created.json()["id"]

    response = await client.delete(
        f"/api/organizations/current/invitations/{invitation_id}"
    )

    assert response.status_code == 204
    listed = await client.get("/api/organizations/current/invitations")
    assert listed.json()[0]["status"] == "revoked"


async def test_revoking_another_organizations_invitation_404s(client, db_session):
    other = Organization(id=uuid.uuid4(), name="Theirs", slug="theirs-2")
    db_session.add(other)
    await db_session.flush()
    inviter = await make_user(
        db_session, email="outsider@example.com", organization_id=other.id
    )
    foreign = Invitation(
        id=uuid.uuid4(),
        organization_id=other.id,
        invited_by=inviter.id,
        email="someone@example.com",
        role=roles.EDITOR,
        token_hash="x" * 64,
        expires_at=security.now() + timedelta(days=1),
    )
    db_session.add(foreign)
    await db_session.flush()

    response = await client.delete(
        f"/api/organizations/current/invitations/{foreign.id}"
    )

    assert response.status_code == 404


# -------------------------------------------------------------- accepting


async def invite_token(db_session, org_id, inviter, email, role=roles.VIEWER) -> str:
    org = await db_session.get(Organization, org_id)
    _, token = await org_service.invite(
        db_session, org, inviter, email, role, is_admin=False
    )
    return token


async def test_previewing_an_invitation_needs_no_session(
    anon_client, db_session, user
):
    """The invitee may not have an account yet."""
    token = await invite_token(
        db_session, SYSTEM_ORG_ID, user, "newcomer@example.com"
    )

    response = await anon_client.get(
        "/api/organizations/invitations/preview", params={"token": token}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["valid"] is True
    assert body["email"] == "newcomer@example.com"
    assert body["organization_name"]


async def test_previewing_an_unknown_token_reports_invalid(anon_client):
    response = await anon_client.get(
        "/api/organizations/invitations/preview", params={"token": "nonsense"}
    )

    assert response.status_code == 200
    assert response.json()["valid"] is False


async def test_accepting_joins_the_organization(anon_client, db_session, user):
    token = await invite_token(
        db_session, SYSTEM_ORG_ID, user, "newcomer@example.com"
    )
    newcomer = await make_user(
        db_session, email="newcomer@example.com", organization_id=None
    )
    await authenticate(anon_client, db_session, newcomer)

    response = await anon_client.post(
        "/api/organizations/invitations/accept", json={"token": token}
    )

    assert response.status_code == 200
    membership = await db_session.scalar(
        select(OrganizationMember).where(OrganizationMember.user_id == newcomer.id)
    )
    assert membership.organization_id == SYSTEM_ORG_ID
    assert membership.role == roles.VIEWER


async def test_accepting_grants_exactly_the_invited_role(
    anon_client, db_session, user, process_map
):
    token = await invite_token(
        db_session, SYSTEM_ORG_ID, user, "newcomer@example.com", role=roles.VIEWER
    )
    newcomer = await make_user(
        db_session, email="newcomer@example.com", organization_id=None
    )
    await authenticate(anon_client, db_session, newcomer)
    await anon_client.post(
        "/api/organizations/invitations/accept", json={"token": token}
    )

    # A viewer, so reads work and writes do not.
    assert (await anon_client.get("/api/maps")).status_code == 200
    assert (
        await anon_client.post("/api/maps", json={"name": "Nope"})
    ).status_code == 403


async def test_an_invitation_is_bound_to_its_address(anon_client, db_session, user):
    """A forwarded link must not let someone else join."""
    token = await invite_token(
        db_session, SYSTEM_ORG_ID, user, "intended@example.com"
    )
    interloper = await make_user(
        db_session, email="someone-else@example.com", organization_id=None
    )
    await authenticate(anon_client, db_session, interloper)

    response = await anon_client.post(
        "/api/organizations/invitations/accept", json={"token": token}
    )

    assert response.status_code == 403
    assert "intended@example.com" in response.json()["detail"]


async def test_an_invitation_is_single_use(anon_client, db_session, user):
    token = await invite_token(
        db_session, SYSTEM_ORG_ID, user, "newcomer@example.com"
    )
    newcomer = await make_user(
        db_session, email="newcomer@example.com", organization_id=None
    )
    await authenticate(anon_client, db_session, newcomer)

    await anon_client.post(
        "/api/organizations/invitations/accept", json={"token": token}
    )
    replay = await anon_client.post(
        "/api/organizations/invitations/accept", json={"token": token}
    )

    assert replay.status_code == 400


async def test_an_expired_invitation_is_refused(anon_client, db_session, user):
    token = await invite_token(
        db_session, SYSTEM_ORG_ID, user, "newcomer@example.com"
    )
    invitation = await db_session.scalar(select(Invitation))
    invitation.expires_at = security.now() - timedelta(seconds=1)
    await db_session.flush()

    newcomer = await make_user(
        db_session, email="newcomer@example.com", organization_id=None
    )
    await authenticate(anon_client, db_session, newcomer)

    response = await anon_client.post(
        "/api/organizations/invitations/accept", json={"token": token}
    )

    assert response.status_code == 400


async def test_a_revoked_invitation_is_refused(anon_client, db_session, user):
    token = await invite_token(
        db_session, SYSTEM_ORG_ID, user, "newcomer@example.com"
    )
    invitation = await db_session.scalar(select(Invitation))
    await org_service.revoke_invitation(db_session, invitation)

    newcomer = await make_user(
        db_session, email="newcomer@example.com", organization_id=None
    )
    await authenticate(anon_client, db_session, newcomer)

    response = await anon_client.post(
        "/api/organizations/invitations/accept", json={"token": token}
    )

    assert response.status_code == 400


async def test_accepting_needs_a_session(anon_client, db_session, user):
    token = await invite_token(
        db_session, SYSTEM_ORG_ID, user, "newcomer@example.com"
    )

    response = await anon_client.post(
        "/api/organizations/invitations/accept", json={"token": token}
    )

    assert response.status_code == 401


async def drop_placeholder(db_session) -> None:
    """Simulate an instance whose seeded placeholder was long since claimed.

    Otherwise registration takes the claim path rather than the ordinary one,
    which is not what these tests are about.
    """
    from app.api.deps import SYSTEM_USER_ID
    from app.models import User

    placeholder = await db_session.get(User, SYSTEM_USER_ID)
    if placeholder is not None:
        await db_session.execute(
            OrganizationMember.__table__.delete().where(
                OrganizationMember.user_id == SYSTEM_USER_ID
            )
        )
        await db_session.delete(placeholder)
        await db_session.flush()


async def test_registering_from_an_invitation_gets_no_personal_organization(
    anon_client, db_session, user
):
    """Otherwise the personal org is the earliest membership, so every request
    resolves to it and accepting the invitation appears to do nothing."""
    await drop_placeholder(db_session)
    await invite_token(db_session, SYSTEM_ORG_ID, user, "newcomer@example.com")

    created = await anon_client.post(
        "/api/auth/register",
        json={"email": "newcomer@example.com", "password": "correct horse battery"},
    )
    new_id = uuid.UUID(created.json()["user"]["id"])

    memberships = (
        await db_session.scalars(
            select(OrganizationMember).where(OrganizationMember.user_id == new_id)
        )
    ).all()
    assert memberships == []


async def test_registering_from_an_invitation_then_accepting_lands_in_that_org(
    anon_client, db_session, user
):
    await drop_placeholder(db_session)
    token = await invite_token(
        db_session, SYSTEM_ORG_ID, user, "newcomer@example.com", role=roles.VIEWER
    )
    registered = await anon_client.post(
        "/api/auth/register",
        json={"email": "newcomer@example.com", "password": "correct horse battery"},
    )
    # Registering sets the cookies; a mutating call also needs the header.
    anon_client.headers[settings.csrf_header_name] = registered.json()["csrf_token"]

    accepted = await anon_client.post(
        "/api/organizations/invitations/accept", json={"token": token}
    )
    assert accepted.status_code == 200, accepted.text

    me = await anon_client.get("/api/auth/me")

    assert me.json()["organization_id"] == str(SYSTEM_ORG_ID)
    assert me.json()["role"] == roles.VIEWER
    assert me.json()["is_admin"] is False


async def test_registering_without_an_invitation_still_gets_an_organization(
    anon_client, db_session
):
    await drop_placeholder(db_session)
    created = await anon_client.post(
        "/api/auth/register",
        json={"email": "solo@example.com", "password": "correct horse battery"},
    )

    assert created.json()["user"]["organization_id"] is not None
