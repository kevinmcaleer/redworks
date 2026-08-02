"""OAuth profile extraction and account linking."""
import pytest
from sqlalchemy import func, select

from app.models import OAuthAccount
from app.services import oauth as oauth_service
from app.services.oauth import GOOGLE, MICROSOFT, ProfileError, extract_profile
from tests.conftest import make_user, requires_db

WORK_TENANT = "11111111-2222-3333-4444-555555555555"
PERSONAL_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad"


# ------------------------------------------------------------ claims parsing


def test_extracts_a_google_profile():
    subject, email, name, verified = extract_profile(
        {
            "sub": "google-123",
            "email": "Kev@Example.com",
            "email_verified": True,
            "name": "Kev",
        }
    )

    assert (subject, email, name, verified) == ("google-123", "kev@example.com", "Kev", True)


def test_falls_back_to_preferred_username():
    """Microsoft omits `email` for some account types."""
    _, email, _, _ = extract_profile(
        {"sub": "ms-1", "preferred_username": "kev@work.example", "tid": WORK_TENANT}
    )

    assert email == "kev@work.example"


def test_falls_back_to_given_name():
    _, _, name, _ = extract_profile(
        {"sub": "s", "email": "a@b.test", "given_name": "Kev"}
    )

    assert name == "Kev"


def test_a_work_tenant_counts_as_verified():
    """The tenant owns the domain, so it vouches for the address."""
    *_, verified = extract_profile(
        {"sub": "s", "email": "kev@work.example", "tid": WORK_TENANT}
    )

    assert verified is True


def test_a_personal_microsoft_account_is_not_vouched_for():
    *_, verified = extract_profile(
        {"sub": "s", "email": "kev@outlook.test", "tid": PERSONAL_TENANT}
    )

    assert verified is False


def test_an_unverified_google_address_is_not_verified():
    *_, verified = extract_profile(
        {"sub": "s", "email": "kev@example.com", "email_verified": False}
    )

    assert verified is False


@pytest.mark.parametrize(
    "claims",
    [
        {"email": "kev@example.com"},  # no subject
        {"sub": "s"},  # no address
        {},
    ],
)
def test_incomplete_claims_are_rejected(claims):
    with pytest.raises(ProfileError):
        extract_profile(claims)


# ----------------------------------------------------------- configuration


def test_an_unknown_provider_is_not_configured():
    assert oauth_service.provider_configured("myspace") is False


def test_providers_report_configuration_from_settings():
    # No credentials are set in the test environment.
    assert oauth_service.provider_configured(GOOGLE) is False
    assert oauth_service.provider_configured(MICROSOFT) is False


@requires_db
async def test_authorize_404s_for_an_unconfigured_provider(anon_client):
    response = await anon_client.get("/api/auth/oauth/google")

    assert response.status_code == 404


@requires_db
async def test_callback_404s_for_an_unconfigured_provider(anon_client):
    response = await anon_client.get("/api/auth/oauth/google/callback")

    assert response.status_code == 404


# --------------------------------------------------------- account linking


@requires_db
async def test_creates_a_user_on_first_sign_in(db_session):
    user = await oauth_service.link_or_create_user(
        db_session, GOOGLE, "sub-1", "new@example.com", "New", email_verified=True
    )

    assert user.email == "new@example.com"
    assert user.password_hash is None, "an OAuth account has no password"
    assert user.is_verified, "the provider already proved the address"


@requires_db
async def test_records_the_provider_identity(db_session):
    user = await oauth_service.link_or_create_user(
        db_session, GOOGLE, "sub-1", "new@example.com", None, email_verified=True
    )

    account = await db_session.scalar(
        select(OAuthAccount).where(OAuthAccount.user_id == user.id)
    )
    assert account.provider == GOOGLE
    assert account.provider_user_id == "sub-1"


@requires_db
async def test_returns_the_same_user_on_a_later_sign_in(db_session):
    first = await oauth_service.link_or_create_user(
        db_session, GOOGLE, "sub-1", "new@example.com", None, email_verified=True
    )
    second = await oauth_service.link_or_create_user(
        db_session, GOOGLE, "sub-1", "new@example.com", None, email_verified=True
    )

    assert first.id == second.id
    count = await db_session.scalar(select(func.count()).select_from(OAuthAccount))
    assert count == 1, "the identity was not recorded twice"


@requires_db
async def test_links_to_an_existing_account_when_the_provider_verified_it(
    db_session,
):
    existing = await make_user(db_session, email="kev@example.com")

    linked = await oauth_service.link_or_create_user(
        db_session, GOOGLE, "sub-1", "kev@example.com", None, email_verified=True
    )

    assert linked.id == existing.id


@requires_db
async def test_refuses_to_link_on_an_unverified_address(db_session):
    """Linking on an unproven address would be account takeover."""
    await make_user(db_session, email="kev@example.com")

    with pytest.raises(ProfileError, match="already has an account"):
        await oauth_service.link_or_create_user(
            db_session, GOOGLE, "sub-1", "kev@example.com", None, email_verified=False
        )


@requires_db
async def test_an_unverified_address_still_creates_a_brand_new_account(db_session):
    """Nothing to take over, so the sign-in proceeds — just unverified."""
    user = await oauth_service.link_or_create_user(
        db_session, MICROSOFT, "sub-9", "fresh@example.com", None, email_verified=False
    )

    assert user.is_verified is False


@requires_db
async def test_a_provider_can_confirm_a_previously_unverified_account(db_session):
    existing = await make_user(db_session, email="kev@example.com", verified=False)
    assert existing.is_verified is False

    await oauth_service.link_or_create_user(
        db_session, GOOGLE, "sub-1", "kev@example.com", None, email_verified=True
    )

    await db_session.refresh(existing)
    assert existing.is_verified


@requires_db
async def test_two_providers_can_share_one_account(db_session):
    user = await oauth_service.link_or_create_user(
        db_session, GOOGLE, "g-1", "kev@example.com", None, email_verified=True
    )
    again = await oauth_service.link_or_create_user(
        db_session, MICROSOFT, "m-1", "kev@example.com", None, email_verified=True
    )

    assert again.id == user.id
    count = await db_session.scalar(
        select(func.count()).select_from(OAuthAccount).where(OAuthAccount.user_id == user.id)
    )
    assert count == 2


@requires_db
async def test_an_oauth_user_gets_an_organization(db_session):
    """Otherwise the account signs in and can reach nothing."""
    from app.models.membership import OrganizationMember

    user = await oauth_service.link_or_create_user(
        db_session, GOOGLE, "sub-1", "new@example.com", None, email_verified=True
    )

    org_id = await db_session.scalar(
        select(OrganizationMember.organization_id).where(
            OrganizationMember.user_id == user.id
        )
    )
    assert org_id is not None

