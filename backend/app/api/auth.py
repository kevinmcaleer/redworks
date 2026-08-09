"""Authentication endpoints.

Sessions are httpOnly cookies with a double-submit CSRF token; see
``app.services.cookies`` for why (issue #16).

Two rules run through every handler here:

* **No user enumeration.** Login and password reset must not reveal whether an
  address has an account — responses and status codes are identical either way.
* **Nothing secret in the body.** Tokens go in cookies; the body carries only
  the profile and the CSRF token.
"""
import logging
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_current_user
from app.config import get_settings
from app.database import get_db
from app.models import User
from app.models.membership import OrganizationMember
from app.models.auth_attempt import PASSWORD_RESET, REGISTER
from app.models.email_token import RESET_PASSWORD, VERIFY_EMAIL
from app.schemas.auth import (
    AuthResponse,
    CurrentUser,
    ForgotPasswordRequest,
    LoginRequest,
    MessageResponse,
    RegisterRequest,
    ResetPasswordRequest,
    VerifyEmailRequest,
)
from app.services import auth as auth_service
from app.services import mail, rate_limit
from app.services import oauth as oauth_service
from app.services.cookies import clear_session_cookies, set_session_cookies
from app.services.security import create_access_token, verify_password

logger = logging.getLogger(__name__)
settings = get_settings()

router = APIRouter()

# Deliberately identical for an unknown address and a wrong password.
INVALID_CREDENTIALS = "Incorrect email or password"

# Deliberately identical whether or not the address has an account.
RESET_SENT = "If that address has an account, a password reset link is on its way."


async def current_user_payload(db: AsyncSession, user: User) -> CurrentUser:
    """The user plus their standing in their organization.

    Built here rather than by `model_validate` alone because role and admin
    status live on the membership, and the UI needs them to decide what to
    offer.
    """
    payload = CurrentUser.model_validate(user)

    membership = await db.scalar(
        select(OrganizationMember)
        .where(OrganizationMember.user_id == user.id)
        .options(selectinload(OrganizationMember.organization))
        .order_by(OrganizationMember.created_at)
        .limit(1)
    )
    if membership is not None:
        payload.organization_id = membership.organization_id
        payload.organization_name = membership.organization.name
        payload.role = membership.role
        payload.is_admin = membership.is_admin
    return payload


async def _start_session(
    request: Request, response: Response, db: AsyncSession, user: User
) -> AuthResponse:
    session, refresh_token = await auth_service.create_session(
        db,
        user,
        user_agent=request.headers.get("user-agent"),
        ip_address=rate_limit.client_ip(request),
    )
    access_token = create_access_token(user.id, session.id)
    csrf_token = set_session_cookies(response, access_token, refresh_token)
    return AuthResponse(
        user=await current_user_payload(db, user),
        csrf_token=csrf_token,
        email_verified=user.is_verified,
    )


@router.post(
    "/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED
)
async def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    ip = rate_limit.client_ip(request)
    if await rate_limit.signup_quota_exceeded(db, ip):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many accounts created from this address. Try again later.",
        )
    await rate_limit.record_attempt(db, REGISTER, ip, ip, succeeded=True)

    if await auth_service.get_user_by_email(db, payload.email) is not None:
        # The one place enumeration cannot be avoided: the address genuinely
        # cannot be reused, so say so rather than fake a success the user
        # would then be unable to explain.
        raise HTTPException(
            status.HTTP_409_CONFLICT, "That email address is already registered"
        )

    user = await auth_service.create_user(
        db,
        email=payload.email,
        password=payload.password,
        display_name=payload.display_name,
    )

    token = await auth_service.issue_email_token(db, user, VERIFY_EMAIL)
    mail.send_verification_email(user.email, token)

    return await _start_session(request, response, db, user)


@router.post("/login", response_model=AuthResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    email = auth_service.normalise_email(payload.email)
    ip = rate_limit.client_ip(request)
    user = await auth_service.get_user_by_email(db, email)

    locked_for = rate_limit.lock_remaining_seconds(user)
    if locked_for:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many failed attempts. Try again in "
            f"{max(1, locked_for // 60)} minute(s).",
        )

    # Runs even when the user is missing so an unknown address takes about as
    # long to reject as a wrong password.
    password_ok = verify_password(payload.password, user.password_hash if user else None)

    if user is None or not password_ok or not user.is_active:
        await rate_limit.register_login_failure(db, email, ip, user)
        # The attempt record and any resulting lock must outlive the rejection.
        # `get_db` rolls back when an endpoint raises, which would erase the
        # very counter that makes brute-force protection work — the lockout
        # would then never trigger, however many times an attacker guessed.
        await db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, INVALID_CREDENTIALS)

    await rate_limit.register_login_success(db, email, ip, user)
    return await _start_session(request, response, db, user)


@router.post("/refresh", response_model=AuthResponse)
async def refresh_token(
    request: Request, response: Response, db: AsyncSession = Depends(get_db)
) -> AuthResponse:
    """Exchange a refresh token for a fresh pair, rotating it.

    Rotation means a stolen refresh token works at most once before the real
    client's next refresh invalidates it.
    """
    token = request.cookies.get(settings.refresh_cookie_name)
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "No session to refresh")

    session = await auth_service.get_session_by_token(db, token)
    rotated = await auth_service.rotate_session(db, session) if session else None
    if rotated is None:
        clear_session_cookies(response)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired")

    session, refresh_token_value = rotated
    user = await db.get(User, session.user_id)
    if user is None or not user.is_active:
        clear_session_cookies(response)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired")

    access_token = create_access_token(user.id, session.id)
    csrf_token = set_session_cookies(response, access_token, refresh_token_value)
    return AuthResponse(
        user=await current_user_payload(db, user),
        csrf_token=csrf_token,
        email_verified=user.is_verified,
    )


@router.post("/logout", response_model=MessageResponse)
async def logout(
    request: Request, response: Response, db: AsyncSession = Depends(get_db)
) -> MessageResponse:
    """Revoke the session and clear its cookies.

    Revoking server-side is the point: clearing cookies alone would leave a
    copied token working until it expired.
    """
    token = request.cookies.get(settings.refresh_cookie_name)
    if token:
        session = await auth_service.get_session_by_token(db, token)
        if session is not None:
            await auth_service.revoke_session(db, session)

    clear_session_cookies(response)
    return MessageResponse(message="Signed out")


@router.get("/me", response_model=CurrentUser)
async def read_me(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> CurrentUser:
    return await current_user_payload(db, user)


@router.post("/verify-email", response_model=MessageResponse)
async def verify_email(
    payload: VerifyEmailRequest, db: AsyncSession = Depends(get_db)
) -> MessageResponse:
    user = await auth_service.verify_email(db, payload.token)
    if user is None:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "That confirmation link is invalid or has expired. Request a new one.",
        )
    return MessageResponse(message="Email address confirmed")


@router.post("/resend-verification", response_model=MessageResponse)
async def resend_verification(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> MessageResponse:
    if user.is_verified:
        return MessageResponse(message="That address is already confirmed")

    token = await auth_service.issue_email_token(db, user, VERIFY_EMAIL)
    mail.send_verification_email(user.email, token)
    return MessageResponse(message="Confirmation link sent")


@router.post("/forgot-password", response_model=MessageResponse)
async def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> MessageResponse:
    """Always reports success, so the response cannot be used to mine addresses."""
    ip = rate_limit.client_ip(request)
    if await rate_limit.reset_quota_exceeded(db, ip):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many reset requests. Try again later.",
        )
    await rate_limit.record_attempt(db, PASSWORD_RESET, ip, ip, succeeded=True)

    user = await auth_service.get_user_by_email(db, payload.email)
    if user is not None and user.is_active:
        token = await auth_service.issue_email_token(db, user, RESET_PASSWORD)
        mail.send_password_reset_email(user.email, token)
    else:
        logger.info("Password reset requested for an address with no account")

    return MessageResponse(message=RESET_SENT)


@router.post("/reset-password", response_model=MessageResponse)
async def reset_password(
    payload: ResetPasswordRequest, db: AsyncSession = Depends(get_db)
) -> MessageResponse:
    user = await auth_service.reset_password(db, payload.token, payload.password)
    if user is None:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "That reset link is invalid or has expired. Request a new one.",
        )
    return MessageResponse(message="Password updated. Sign in with your new password.")


# ---------------------------------------------------------------------- oauth


def _callback_url(request: Request, provider: str) -> str:
    return str(request.url_for("oauth_callback", provider=provider))


@router.get("/oauth/{provider}")
async def oauth_authorize(provider: str, request: Request):
    """Send the browser to the provider's consent screen."""
    if not oauth_service.provider_configured(provider):
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, f"{provider} sign-in is not configured"
        )

    client = oauth_service.oauth.create_client(provider)
    return await client.authorize_redirect(request, _callback_url(request, provider))


@router.get("/oauth/{provider}/callback", name="oauth_callback")
async def oauth_callback(
    provider: str, request: Request, db: AsyncSession = Depends(get_db)
):
    """Complete the exchange, sign the user in, and return them to the app.

    Errors redirect back to the login page with a message rather than
    rendering an API error, because the user is in a browser mid-journey.
    """
    if not oauth_service.provider_configured(provider):
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, f"{provider} sign-in is not configured"
        )

    client = oauth_service.oauth.create_client(provider)
    try:
        token = await client.authorize_access_token(request)
        claims = token.get("userinfo") or await client.userinfo(token=token)
        subject, email, name, verified = oauth_service.extract_profile(dict(claims))
        user = await oauth_service.link_or_create_user(
            db, provider, subject, email, name, verified
        )
    except oauth_service.ProfileError as exc:
        return _oauth_failure(str(exc))
    except Exception as exc:  # authlib raises a family of provider errors
        logger.warning("OAuth callback failed for %s: %s", provider, exc)
        return _oauth_failure("Sign-in with that provider failed. Please try again.")

    redirect = RedirectResponse(
        f"{settings.frontend_base_url}/", status_code=status.HTTP_303_SEE_OTHER
    )
    await _start_session(request, redirect, db, user)
    return redirect


def _oauth_failure(message: str) -> RedirectResponse:
    return RedirectResponse(
        f"{settings.frontend_base_url}/login?error={quote(message)}",
        status_code=status.HTTP_303_SEE_OTHER,
    )
