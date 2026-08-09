"""Session cookie handling.

Issue #16 decision: **tokens live in httpOnly cookies, not localStorage.**

localStorage is readable by any script on the origin, so a single XSS — in a
dependency, or in user-supplied node labels rendered unsafely — hands over a
token valid for its whole lifetime. httpOnly cookies are not reachable from
JavaScript, at the cost of needing CSRF protection, which is what the
double-submit token below provides.

The CSRF cookie is deliberately *not* httpOnly: the frontend has to read it to
echo it back in a header. That is safe because an attacker's page on another
origin cannot read our cookies, so it cannot forge the matching header.
"""
import secrets

from fastapi import Request, Response

from app.config import get_settings

settings = get_settings()


def _common(max_age: int) -> dict:
    options = {
        "max_age": max_age,
        "secure": settings.cookie_secure,
        "samesite": settings.cookie_samesite,
        "path": "/",
    }
    if settings.cookie_domain:
        options["domain"] = settings.cookie_domain
    return options


def set_session_cookies(
    response: Response, access_token: str, refresh_token: str
) -> str:
    """Attach the session cookies and return the CSRF token to echo back."""
    access_max_age = settings.jwt_expiration_minutes * 60
    refresh_max_age = settings.refresh_expiration_days * 24 * 3600

    response.set_cookie(
        settings.session_cookie_name,
        access_token,
        httponly=True,
        **_common(access_max_age),
    )
    response.set_cookie(
        settings.refresh_cookie_name,
        refresh_token,
        httponly=True,
        **_common(refresh_max_age),
    )

    csrf_token = secrets.token_urlsafe(32)
    response.set_cookie(
        settings.csrf_cookie_name,
        csrf_token,
        httponly=False,  # the frontend must read this to echo it in a header
        **_common(refresh_max_age),
    )
    return csrf_token


def clear_session_cookies(response: Response) -> None:
    for name in (
        settings.session_cookie_name,
        settings.refresh_cookie_name,
        settings.csrf_cookie_name,
    ):
        response.delete_cookie(
            name,
            path="/",
            domain=settings.cookie_domain or None,
            secure=settings.cookie_secure,
            samesite=settings.cookie_samesite,
        )


def csrf_token_matches(request: Request) -> bool:
    """Double-submit check: the header must equal the cookie.

    Compared with ``compare_digest`` so the check does not leak the token
    through response timing.
    """
    cookie = request.cookies.get(settings.csrf_cookie_name)
    header = request.headers.get(settings.csrf_header_name)
    if not cookie or not header:
        return False
    return secrets.compare_digest(cookie, header)
