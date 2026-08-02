"""Authentication: registration, sessions, verification, reset, lockout."""
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app.api.deps import SYSTEM_ORG_ID, SYSTEM_USER_ID
from app.config import get_settings
from app.models import EmailToken, Organization, ProcessMap, Session, User
from app.models.email_token import RESET_PASSWORD, VERIFY_EMAIL
from app.models import roles
from app.models.membership import OrganizationMember
from app.services import auth as auth_service
from app.services import security
from tests.conftest import authenticate, make_user, requires_db

pytestmark = requires_db

settings = get_settings()

PASSWORD = "correct horse battery"


def register_payload(**over) -> dict:
    body = {
        "email": "new@example.com",
        "password": PASSWORD,
        "display_name": "New Person",
    }
    body.update(over)
    return body


async def cookie_names(response) -> set[str]:
    return {
        header.split("=", 1)[0]
        for header in response.headers.get_list("set-cookie")
    }


# ------------------------------------------------------------- registration


async def test_register_creates_an_account_and_signs_in(anon_client):
    response = await anon_client.post("/api/auth/register", json=register_payload())

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["user"]["email"] == "new@example.com"
    assert body["email_verified"] is False
    assert body["csrf_token"]


async def test_register_sets_httponly_session_cookies(anon_client):
    """Issue #16 — the token must not be reachable from JavaScript."""
    response = await anon_client.post("/api/auth/register", json=register_payload())

    headers = response.headers.get_list("set-cookie")
    access = next(h for h in headers if h.startswith(settings.session_cookie_name))
    refresh = next(h for h in headers if h.startswith(settings.refresh_cookie_name))
    csrf = next(h for h in headers if h.startswith(settings.csrf_cookie_name))

    assert "HttpOnly" in access
    assert "HttpOnly" in refresh
    # The CSRF cookie is deliberately readable — the client echoes it back.
    assert "HttpOnly" not in csrf


async def test_register_puts_no_token_in_the_body(anon_client):
    response = await anon_client.post("/api/auth/register", json=register_payload())

    serialised = response.text.lower()
    assert "access_token" not in serialised
    assert "refresh" not in serialised


async def test_register_normalises_the_address(anon_client, db_session):
    await anon_client.post(
        "/api/auth/register", json=register_payload(email="MiXeD@Example.COM")
    )

    assert await auth_service.get_user_by_email(db_session, "mixed@example.com")


async def test_register_rejects_a_duplicate_address(anon_client, db_session):
    await make_user(db_session, email="taken@example.com")

    response = await anon_client.post(
        "/api/auth/register", json=register_payload(email="taken@example.com")
    )

    assert response.status_code == 409


async def test_register_rejects_a_short_password(anon_client):
    response = await anon_client.post(
        "/api/auth/register", json=register_payload(password="short")
    )

    assert response.status_code == 422


async def test_register_rejects_a_password_over_the_bcrypt_limit(anon_client):
    response = await anon_client.post(
        "/api/auth/register", json=register_payload(password="x" * 100)
    )

    assert response.status_code == 422


async def test_register_rejects_a_malformed_address(anon_client):
    response = await anon_client.post(
        "/api/auth/register", json=register_payload(email="not-an-address")
    )

    assert response.status_code == 422


async def test_register_issues_a_verification_token(anon_client, db_session):
    await anon_client.post("/api/auth/register", json=register_payload())

    count = await db_session.scalar(
        select(func.count())
        .select_from(EmailToken)
        .where(EmailToken.purpose == VERIFY_EMAIL)
    )
    assert count == 1


# ------------------------------------------------- claiming the placeholder


async def test_first_registration_claims_the_seeded_organization(
    anon_client, db_session
):
    """Roadmap 01 attributed everything to a placeholder; the first real user
    inherits it."""
    orphan = ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=SYSTEM_USER_ID,
        name="Made before auth existed",
    )
    db_session.add(orphan)
    await db_session.flush()

    response = await anon_client.post("/api/auth/register", json=register_payload())
    new_id = uuid.UUID(response.json()["user"]["id"])

    await db_session.refresh(orphan)
    assert orphan.created_by == new_id, "the map moved to the new owner"

    membership = await db_session.scalar(
        select(OrganizationMember).where(
            OrganizationMember.organization_id == SYSTEM_ORG_ID
        )
    )
    assert membership.user_id == new_id
    assert membership.role == roles.EDITOR
    assert membership.is_admin is True

    assert await db_session.get(User, SYSTEM_USER_ID) is None, "placeholder removed"


async def test_claiming_leaves_no_orphaned_rows(anon_client, db_session):
    await anon_client.post("/api/auth/register", json=register_payload())

    orphans = await db_session.scalar(
        select(func.count())
        .select_from(ProcessMap)
        .where(ProcessMap.created_by == SYSTEM_USER_ID)
    )
    assert orphans == 0
    memberships = await db_session.scalar(
        select(func.count())
        .select_from(OrganizationMember)
        .where(OrganizationMember.user_id == SYSTEM_USER_ID)
    )
    assert memberships == 0


async def test_second_registration_gets_its_own_organization(
    anon_client, db_session
):
    """Without this the second user has nowhere to work and every call 403s."""
    await anon_client.post("/api/auth/register", json=register_payload())
    second = await anon_client.post(
        "/api/auth/register", json=register_payload(email="second@example.com")
    )

    assert second.status_code == 201
    second_id = uuid.UUID(second.json()["user"]["id"])

    org_id = await db_session.scalar(
        select(OrganizationMember.organization_id).where(
            OrganizationMember.user_id == second_id
        )
    )
    assert org_id is not None
    assert org_id != SYSTEM_ORG_ID, "must not join the first user's organization"


async def test_personal_organization_slugs_do_not_collide(anon_client, db_session):
    await make_user(db_session, email="kev@other.test")
    await anon_client.post("/api/auth/register", json=register_payload())
    await anon_client.post(
        "/api/auth/register", json=register_payload(email="new@another.test")
    )

    slugs = (await db_session.scalars(select(Organization.slug))).all()
    assert len(slugs) == len(set(slugs))


# -------------------------------------------------------------------- login


async def test_login_succeeds(anon_client, db_session):
    user = await make_user(db_session, email="kev@example.com", password=PASSWORD)

    response = await anon_client.post(
        "/api/auth/login", json={"email": user.email, "password": PASSWORD}
    )

    assert response.status_code == 200
    assert response.json()["user"]["id"] == str(user.id)


async def test_login_is_case_insensitive_on_the_address(anon_client, db_session):
    await make_user(db_session, email="kev@example.com", password=PASSWORD)

    response = await anon_client.post(
        "/api/auth/login", json={"email": "KEV@EXAMPLE.COM", "password": PASSWORD}
    )

    assert response.status_code == 200


async def test_login_rejects_a_wrong_password(anon_client, db_session):
    await make_user(db_session, password=PASSWORD)

    response = await anon_client.post(
        "/api/auth/login", json={"email": "kev@example.com", "password": "wrong"}
    )

    assert response.status_code == 401


async def test_login_does_not_reveal_whether_an_address_exists(
    anon_client, db_session
):
    await make_user(db_session, email="known@example.com", password=PASSWORD)

    wrong_password = await anon_client.post(
        "/api/auth/login", json={"email": "known@example.com", "password": "nope"}
    )
    unknown_address = await anon_client.post(
        "/api/auth/login", json={"email": "nobody@example.com", "password": "nope"}
    )

    assert wrong_password.status_code == unknown_address.status_code == 401
    assert wrong_password.json()["detail"] == unknown_address.json()["detail"]


async def test_login_rejects_a_deactivated_account(anon_client, db_session):
    user = await make_user(db_session, password=PASSWORD)
    user.is_active = False
    await db_session.flush()

    response = await anon_client.post(
        "/api/auth/login", json={"email": user.email, "password": PASSWORD}
    )

    assert response.status_code == 401


async def test_login_rejects_an_oauth_only_account(anon_client, db_session):
    """An account with no password must not be signable-in with an empty one."""
    user = User(id=uuid.uuid4(), email="oauth@example.com", password_hash=None)
    db_session.add(user)
    await db_session.flush()

    response = await anon_client.post(
        "/api/auth/login", json={"email": user.email, "password": ""}
    )

    assert response.status_code == 401


# ----------------------------------------------------------------- lockout


async def test_repeated_failures_lock_the_account(anon_client, db_session):
    user = await make_user(db_session, password=PASSWORD)

    for _ in range(settings.login_max_attempts):
        await anon_client.post(
            "/api/auth/login", json={"email": user.email, "password": "wrong"}
        )

    await db_session.refresh(user)
    assert user.locked_until is not None


async def test_a_locked_account_is_refused_even_with_the_right_password(
    anon_client, db_session
):
    user = await make_user(db_session, password=PASSWORD)
    user.locked_until = security.now() + timedelta(minutes=10)
    await db_session.flush()

    response = await anon_client.post(
        "/api/auth/login", json={"email": user.email, "password": PASSWORD}
    )

    assert response.status_code == 429
    assert "try again" in response.json()["detail"].lower()


async def test_an_expired_lock_no_longer_blocks(anon_client, db_session):
    user = await make_user(db_session, password=PASSWORD)
    user.locked_until = security.now() - timedelta(minutes=1)
    await db_session.flush()

    response = await anon_client.post(
        "/api/auth/login", json={"email": user.email, "password": PASSWORD}
    )

    assert response.status_code == 200


async def test_a_successful_login_clears_the_lock(anon_client, db_session):
    user = await make_user(db_session, password=PASSWORD)
    user.locked_until = security.now() - timedelta(minutes=1)
    await db_session.flush()

    await anon_client.post(
        "/api/auth/login", json={"email": user.email, "password": PASSWORD}
    )

    await db_session.refresh(user)
    assert user.locked_until is None


async def test_a_successful_login_also_forgives_the_earlier_failures(
    anon_client, db_session
):
    """Otherwise one typo after unlocking re-locks straight away, and anyone
    who knows the address can lock it out forever with a guess every window."""
    user = await make_user(db_session, password=PASSWORD)
    for _ in range(settings.login_max_attempts):
        await anon_client.post(
            "/api/auth/login", json={"email": user.email, "password": "wrong"}
        )
    # Serve the sentence, then sign in properly.
    user.locked_until = None
    await db_session.flush()
    await anon_client.post(
        "/api/auth/login", json={"email": user.email, "password": PASSWORD}
    )

    # A single mistake afterwards must not immediately re-lock.
    await anon_client.post(
        "/api/auth/login", json={"email": user.email, "password": "wrong"}
    )

    await db_session.refresh(user)
    assert user.locked_until is None


async def test_failed_logins_for_an_unknown_address_do_not_error(anon_client):
    for _ in range(settings.login_max_attempts + 1):
        response = await anon_client.post(
            "/api/auth/login", json={"email": "ghost@example.com", "password": "x"}
        )
        assert response.status_code == 401


# ------------------------------------------------------------------- CSRF


async def test_a_mutation_without_a_csrf_header_is_refused(
    anon_client, db_session, user
):
    await authenticate(anon_client, db_session, user)
    del anon_client.headers[settings.csrf_header_name]

    response = await anon_client.post("/api/maps", json={"name": "Sneaky"})

    assert response.status_code == 403
    assert "csrf" in response.json()["detail"].lower()


async def test_a_mismatched_csrf_header_is_refused(anon_client, db_session, user):
    await authenticate(anon_client, db_session, user)
    anon_client.headers[settings.csrf_header_name] = "not-the-cookie"

    response = await anon_client.post("/api/maps", json={"name": "Sneaky"})

    assert response.status_code == 403


async def test_reads_do_not_need_a_csrf_token(anon_client, db_session, user):
    await authenticate(anon_client, db_session, user)
    del anon_client.headers[settings.csrf_header_name]

    response = await anon_client.get("/api/maps")

    assert response.status_code == 200


# --------------------------------------------------------------- sessions


async def test_an_unauthenticated_request_is_401(anon_client):
    assert (await anon_client.get("/api/maps")).status_code == 401


async def test_a_tampered_access_token_is_rejected(anon_client, db_session, user):
    await authenticate(anon_client, db_session, user)
    anon_client.cookies.set(settings.session_cookie_name, "not.a.jwt")

    assert (await anon_client.get("/api/maps")).status_code == 401


async def test_refresh_rotates_the_token(anon_client, db_session, user):
    await authenticate(anon_client, db_session, user)
    before = anon_client.cookies[settings.refresh_cookie_name]

    response = await anon_client.post("/api/auth/refresh")

    assert response.status_code == 200
    assert anon_client.cookies[settings.refresh_cookie_name] != before


async def test_a_rotated_refresh_token_cannot_be_reused(
    anon_client, db_session, user
):
    """A stolen refresh token is good for at most one use."""
    await authenticate(anon_client, db_session, user)
    stolen = anon_client.cookies[settings.refresh_cookie_name]

    await anon_client.post("/api/auth/refresh")

    anon_client.cookies.set(settings.refresh_cookie_name, stolen)
    assert (await anon_client.post("/api/auth/refresh")).status_code == 401


async def test_refresh_without_a_cookie_is_401(anon_client):
    assert (await anon_client.post("/api/auth/refresh")).status_code == 401


async def test_logout_revokes_the_session_server_side(
    anon_client, db_session, user
):
    """Clearing cookies is not enough — a copied token must stop working."""
    await authenticate(anon_client, db_session, user)
    access_token = anon_client.cookies[settings.session_cookie_name]

    assert (await anon_client.post("/api/auth/logout")).status_code == 200

    # Replay the access token the browser was told to forget.
    anon_client.cookies.set(settings.session_cookie_name, access_token)
    assert (await anon_client.get("/api/maps")).status_code == 401


async def test_logout_without_a_session_still_succeeds(anon_client):
    assert (await anon_client.post("/api/auth/logout")).status_code == 200


async def test_a_revoked_session_cannot_be_refreshed(anon_client, db_session, user):
    await authenticate(anon_client, db_session, user)
    await anon_client.post("/api/auth/logout")

    assert (await anon_client.post("/api/auth/refresh")).status_code == 401


async def test_an_expired_session_is_rejected(anon_client, db_session, user):
    session, token = await auth_service.create_session(db_session, user)
    session.expires_at = security.now() - timedelta(seconds=1)
    await db_session.flush()

    anon_client.cookies.set(
        settings.session_cookie_name,
        security.create_access_token(user.id, session.id),
    )
    assert (await anon_client.get("/api/maps")).status_code == 401


# -------------------------------------------------- verification and reset


async def test_verifying_an_address_marks_the_account(anon_client, db_session):
    user = await make_user(db_session, verified=False)
    token = await auth_service.issue_email_token(db_session, user, VERIFY_EMAIL)

    response = await anon_client.post(
        "/api/auth/verify-email", json={"token": token}
    )

    assert response.status_code == 200
    await db_session.refresh(user)
    assert user.is_verified


async def test_a_verification_token_is_single_use(anon_client, db_session):
    user = await make_user(db_session, verified=False)
    token = await auth_service.issue_email_token(db_session, user, VERIFY_EMAIL)

    await anon_client.post("/api/auth/verify-email", json={"token": token})
    replay = await anon_client.post("/api/auth/verify-email", json={"token": token})

    assert replay.status_code == 400


async def test_an_expired_verification_token_is_refused(anon_client, db_session):
    user = await make_user(db_session, verified=False)
    token = await auth_service.issue_email_token(db_session, user, VERIFY_EMAIL)
    row = await db_session.scalar(select(EmailToken).where(EmailToken.user_id == user.id))
    row.expires_at = security.now() - timedelta(seconds=1)
    await db_session.flush()

    response = await anon_client.post(
        "/api/auth/verify-email", json={"token": token}
    )

    assert response.status_code == 400


async def test_a_verification_token_cannot_reset_a_password(
    anon_client, db_session
):
    """Purpose is checked, so links are not interchangeable."""
    user = await make_user(db_session, verified=False)
    token = await auth_service.issue_email_token(db_session, user, VERIFY_EMAIL)

    response = await anon_client.post(
        "/api/auth/reset-password", json={"token": token, "password": "a new password"}
    )

    assert response.status_code == 400


async def test_forgot_password_says_the_same_thing_either_way(
    anon_client, db_session
):
    await make_user(db_session, email="known@example.com")

    known = await anon_client.post(
        "/api/auth/forgot-password", json={"email": "known@example.com"}
    )
    unknown = await anon_client.post(
        "/api/auth/forgot-password", json={"email": "nobody@example.com"}
    )

    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json()


async def test_forgot_password_issues_a_token_for_a_real_account(
    anon_client, db_session
):
    user = await make_user(db_session, email="known@example.com")

    await anon_client.post(
        "/api/auth/forgot-password", json={"email": "known@example.com"}
    )

    count = await db_session.scalar(
        select(func.count())
        .select_from(EmailToken)
        .where(EmailToken.user_id == user.id, EmailToken.purpose == RESET_PASSWORD)
    )
    assert count == 1


async def test_reset_changes_the_password(anon_client, db_session):
    user = await make_user(db_session, password=PASSWORD)
    token = await auth_service.issue_email_token(db_session, user, RESET_PASSWORD)

    response = await anon_client.post(
        "/api/auth/reset-password",
        json={"token": token, "password": "a brand new password"},
    )

    assert response.status_code == 200
    await db_session.refresh(user)
    assert security.verify_password("a brand new password", user.password_hash)
    assert not security.verify_password(PASSWORD, user.password_hash)


async def test_reset_revokes_existing_sessions(anon_client, db_session):
    """Whoever prompted the reset may already be signed in somewhere."""
    user = await make_user(db_session, password=PASSWORD)
    session, _ = await auth_service.create_session(db_session, user)
    token = await auth_service.issue_email_token(db_session, user, RESET_PASSWORD)

    await anon_client.post(
        "/api/auth/reset-password", json={"token": token, "password": "another one"}
    )

    await db_session.refresh(session)
    assert session.revoked_at is not None


async def test_reset_clears_a_lockout(anon_client, db_session):
    user = await make_user(db_session)
    user.locked_until = security.now() + timedelta(minutes=30)
    await db_session.flush()
    token = await auth_service.issue_email_token(db_session, user, RESET_PASSWORD)

    await anon_client.post(
        "/api/auth/reset-password", json={"token": token, "password": "another one"}
    )

    await db_session.refresh(user)
    assert user.locked_until is None


async def test_requesting_a_new_reset_link_kills_the_previous_one(
    anon_client, db_session
):
    user = await make_user(db_session)
    first = await auth_service.issue_email_token(db_session, user, RESET_PASSWORD)
    await auth_service.issue_email_token(db_session, user, RESET_PASSWORD)

    response = await anon_client.post(
        "/api/auth/reset-password", json={"token": first, "password": "another one"}
    )

    assert response.status_code == 400


async def test_reset_rejects_a_weak_password(anon_client, db_session):
    user = await make_user(db_session)
    token = await auth_service.issue_email_token(db_session, user, RESET_PASSWORD)

    response = await anon_client.post(
        "/api/auth/reset-password", json={"token": token, "password": "short"}
    )

    assert response.status_code == 422


# ------------------------------------------------------- verification gate


async def test_an_unverified_user_can_read(anon_client, db_session):
    unverified = await make_user(db_session, verified=False)
    await authenticate(anon_client, db_session, unverified)

    assert (await anon_client.get("/api/maps")).status_code == 200


async def test_an_unverified_user_cannot_write(anon_client, db_session):
    unverified = await make_user(db_session, verified=False)
    await authenticate(anon_client, db_session, unverified)

    response = await anon_client.post("/api/maps", json={"name": "Blocked"})

    assert response.status_code == 403
    assert "confirm your email" in response.json()["detail"].lower()


async def test_resend_verification(anon_client, db_session):
    unverified = await make_user(db_session, verified=False)
    await authenticate(anon_client, db_session, unverified)

    response = await anon_client.post("/api/auth/resend-verification")

    assert response.status_code == 200
    count = await db_session.scalar(
        select(func.count())
        .select_from(EmailToken)
        .where(EmailToken.user_id == unverified.id)
    )
    assert count == 1


async def test_resend_verification_is_a_no_op_once_verified(client):
    response = await client.post("/api/auth/resend-verification")

    assert response.status_code == 200
    assert "already" in response.json()["message"].lower()


# --------------------------------------------------------------------- me


async def test_auth_me_returns_the_signed_in_user(client, user):
    response = await client.get("/api/auth/me")

    assert response.status_code == 200
    assert response.json()["id"] == str(user.id)


async def test_auth_me_requires_a_session(anon_client):
    assert (await anon_client.get("/api/auth/me")).status_code == 401
