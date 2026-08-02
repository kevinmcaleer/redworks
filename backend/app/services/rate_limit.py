"""Brute-force protection for the authentication endpoints.

Counters live in ``auth_attempts`` rather than process memory so limits survive
a restart and hold across more than one uvicorn worker.

Two different shapes of limit:

* **Login** locks the *account* after repeated failures, because the attacker
  varies the password against one address. The lock is recorded on the user so
  it is visible and clearable.
* **Register and password reset** throttle the *client IP*, because there the
  attacker varies the address — to mine for valid accounts, or to have the
  server send mail on their behalf.
"""
import logging
from datetime import timedelta

from fastapi import Request
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models import AuthAttempt, User
from app.models.auth_attempt import LOGIN, PASSWORD_RESET, REGISTER
from app.services.security import now

logger = logging.getLogger(__name__)
settings = get_settings()

UNKNOWN_IP = "unknown"


def client_ip(request: Request) -> str:
    """Best-effort client address.

    Trusts ``X-Forwarded-For`` only for its first hop, and only because the
    deployment terminates TLS at a reverse proxy (see design/deployment_tasks).
    Without a proxy this header is attacker-controlled, so limits keyed on it
    are a speed bump rather than a guarantee.
    """
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:45]
    return request.client.host[:45] if request.client else UNKNOWN_IP


async def record_attempt(
    db: AsyncSession,
    kind: str,
    identifier: str,
    ip_address: str | None,
    succeeded: bool,
) -> None:
    db.add(
        AuthAttempt(
            kind=kind,
            identifier=identifier[:320].lower(),
            ip_address=ip_address,
            succeeded=succeeded,
            # Set here rather than left to the column default: Postgres `now()`
            # is the *transaction's* start time, so two attempts in one
            # transaction would be indistinguishable and their order lost.
            created_at=now(),
        )
    )
    await db.flush()


async def _last_success_at(db: AsyncSession, kind: str, identifier: str):
    return await db.scalar(
        select(func.max(AuthAttempt.created_at)).where(
            AuthAttempt.kind == kind,
            AuthAttempt.identifier == identifier[:320].lower(),
            AuthAttempt.succeeded.is_(True),
        )
    )


async def _recent_failures(
    db: AsyncSession, kind: str, identifier: str, window_minutes: int
) -> int:
    """Failures inside the window, but only since the last successful sign-in.

    Without that second bound, proving you own the account clears the lock yet
    leaves the failures that caused it: the next mistyped password re-locks
    immediately, and an attacker who knows your address can keep you out
    indefinitely with one guess every quarter of an hour.
    """
    window_start = now() - timedelta(minutes=window_minutes)
    last_success = await _last_success_at(db, kind, identifier)

    conditions = [
        AuthAttempt.kind == kind,
        AuthAttempt.identifier == identifier[:320].lower(),
        AuthAttempt.succeeded.is_(False),
        AuthAttempt.created_at >= window_start,
    ]
    if last_success is not None:
        # Strictly after: the success itself must not be counted against you.
        conditions.append(AuthAttempt.created_at > last_success)

    return await db.scalar(
        select(func.count()).select_from(AuthAttempt).where(*conditions)
    )


async def _recent_total(
    db: AsyncSession, kind: str, identifier: str, window_minutes: int
) -> int:
    since = now() - timedelta(minutes=window_minutes)
    return await db.scalar(
        select(func.count())
        .select_from(AuthAttempt)
        .where(
            AuthAttempt.kind == kind,
            AuthAttempt.identifier == identifier[:320].lower(),
            AuthAttempt.created_at >= since,
        )
    )


def lock_remaining_seconds(user: User | None) -> int:
    """Seconds until an account's lock expires, or 0 if it is not locked."""
    if user is None or user.locked_until is None:
        return 0
    remaining = (user.locked_until - now()).total_seconds()
    return max(0, int(remaining))


async def register_login_failure(
    db: AsyncSession, email: str, ip_address: str | None, user: User | None
) -> None:
    """Record a failed login and lock the account if it has had too many.

    The attempt is recorded whether or not the address exists, so the timing
    and response of a wrong password and an unknown address stay alike.
    """
    await record_attempt(db, LOGIN, email, ip_address, succeeded=False)

    if user is None:
        return

    failures = await _recent_failures(
        db, LOGIN, email, settings.login_attempt_window_minutes
    )
    if failures >= settings.login_max_attempts:
        user.locked_until = now() + timedelta(minutes=settings.login_lockout_minutes)
        await db.flush()
        logger.warning(
            "Locked account %s after %s failed logins", user.id, failures
        )


async def register_login_success(
    db: AsyncSession, email: str, ip_address: str | None, user: User
) -> None:
    await record_attempt(db, LOGIN, email, ip_address, succeeded=True)
    if user.locked_until is not None:
        user.locked_until = None
        await db.flush()


async def signup_quota_exceeded(db: AsyncSession, ip_address: str) -> bool:
    count = await _recent_total(db, REGISTER, ip_address, 60)
    return count >= settings.signup_max_per_ip


async def reset_quota_exceeded(db: AsyncSession, ip_address: str) -> bool:
    count = await _recent_total(db, PASSWORD_RESET, ip_address, 60)
    return count >= settings.reset_max_per_ip
