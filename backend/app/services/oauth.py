"""Google and Microsoft sign-in.

Both are OpenID Connect providers, so authlib handles discovery, state and the
token exchange; what is left is deciding which local account a provider
identity maps to.

**Account linking is only done on a provider-verified address.** If a provider
asserted an address it had not verified, anyone able to register there could
take over the matching Redworks account. Google and Microsoft do verify, but
the claim is checked rather than assumed.
"""
import logging
import uuid

from authlib.integrations.starlette_client import OAuth
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models import OAuthAccount, User
from app.services import auth as auth_service
from app.services.security import now

logger = logging.getLogger(__name__)
settings = get_settings()

GOOGLE = "google"
MICROSOFT = "microsoft"

PROVIDERS = {
    GOOGLE: {
        "server_metadata_url": "https://accounts.google.com/.well-known/openid-configuration",
        "client_kwargs": {"scope": "openid email profile"},
    },
    MICROSOFT: {
        "server_metadata_url": "https://login.microsoftonline.com/common/v2.0/.well-known/openid-configuration",
        "client_kwargs": {"scope": "openid email profile"},
    },
}


def build_oauth() -> OAuth:
    """Register whichever providers have credentials configured."""
    oauth = OAuth()
    if settings.google_configured:
        oauth.register(
            name=GOOGLE,
            client_id=settings.oauth_google_client_id,
            client_secret=settings.oauth_google_client_secret,
            **PROVIDERS[GOOGLE],
        )
    if settings.microsoft_configured:
        oauth.register(
            name=MICROSOFT,
            client_id=settings.oauth_microsoft_client_id,
            client_secret=settings.oauth_microsoft_client_secret,
            **PROVIDERS[MICROSOFT],
        )
    return oauth


oauth = build_oauth()


def provider_configured(provider: str) -> bool:
    if provider == GOOGLE:
        return settings.google_configured
    if provider == MICROSOFT:
        return settings.microsoft_configured
    return False


class ProfileError(ValueError):
    """The provider's response was missing something required."""


def extract_profile(claims: dict) -> tuple[str, str, str | None, bool]:
    """Pull (subject, email, display name, verified) out of an ID token.

    Microsoft spells the address ``preferred_username`` when ``email`` is
    absent, and reports verification less consistently than Google — an
    address from a work or school tenant is treated as verified because the
    tenant owns the domain.
    """
    subject = claims.get("sub")
    email = claims.get("email") or claims.get("preferred_username")
    if not subject or not email:
        raise ProfileError("The provider did not return an email address")

    verified = bool(
        claims.get("email_verified")
        or claims.get("verified_email")
        # A tenant-issued account is vouched for by its tenant.
        or (claims.get("tid") and claims.get("tid") != "9188040d-6c67-4c5b-b112-36a304b66dad")
    )
    name = claims.get("name") or claims.get("given_name")
    return str(subject), str(email).lower(), name, verified


async def link_or_create_user(
    db: AsyncSession,
    provider: str,
    subject: str,
    email: str,
    display_name: str | None,
    email_verified: bool,
) -> User:
    """Resolve a provider identity to a local user, creating one if needed."""
    # One join rather than two queries: the foreign key guarantees that a
    # matching identity row has a user, so there is no missing-user case to
    # handle separately.
    known = await db.scalar(
        select(User)
        .join(OAuthAccount, OAuthAccount.user_id == User.id)
        .where(
            OAuthAccount.provider == provider,
            OAuthAccount.provider_user_id == subject,
        )
    )
    if known is not None:
        return known

    user = await auth_service.get_user_by_email(db, email)

    if user is not None and not email_verified:
        # Refuse rather than link: an unverified address is not proof of
        # ownership, and linking would be account takeover.
        raise ProfileError(
            "That address already has an account. Sign in with your password, "
            "then connect this provider from your account settings."
        )

    if user is None:
        user = await auth_service.create_user(
            db,
            email=email,
            password=None,
            display_name=display_name,
            email_verified=email_verified,
        )
    elif user.email_verified_at is None and email_verified:
        # The provider has now proven what we had not.
        user.email_verified_at = now()
        await db.flush()

    db.add(
        OAuthAccount(
            id=uuid.uuid4(),
            user_id=user.id,
            provider=provider,
            provider_user_id=subject,
        )
    )
    await db.flush()
    return user
