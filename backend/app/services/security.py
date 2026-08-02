"""Password hashing, access tokens, and opaque secrets.

Two kinds of token are used deliberately:

* The **access token** is a short-lived signed JWT. It is stateless, so every
  request can be authorised without touching the database.
* The **refresh token** and the email verification / password reset tokens are
  opaque random strings. Only their hashes are stored, so a database leak does
  not hand over working credentials, and revocation is a row update rather than
  a blocklist of still-valid JWTs.
"""
import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone

import bcrypt
from jose import JWTError, jwt

from app.config import get_settings

settings = get_settings()

# bcrypt refuses input past 72 bytes rather than silently truncating it, so
# the limit is surfaced to the user as a validation error.
#
# bcrypt is used directly rather than through passlib: passlib's last release
# predates bcrypt 4.1, which removed the `__about__` attribute it reads, and
# the combination raises on every hash.
MAX_PASSWORD_BYTES = 72
MIN_PASSWORD_LENGTH = 8

ACCESS_TOKEN_TYPE = "access"


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt(rounds=settings.bcrypt_rounds)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("ascii")


def verify_password(password: str, password_hash: str | None) -> bool:
    """Check a password, treating an account with no password as unverifiable.

    OAuth-only accounts have no hash. Returning False rather than raising keeps
    the login path's timing and error message identical either way.
    """
    if not password_hash:
        return False
    try:
        return bcrypt.checkpw(
            password.encode("utf-8"), password_hash.encode("utf-8")
        )
    except ValueError:
        # An over-long password or a malformed stored hash — a failed login,
        # not a 500.
        return False


def password_problem(password: str) -> str | None:
    """Return why a password is unacceptable, or None if it is fine."""
    if len(password) < MIN_PASSWORD_LENGTH:
        return f"Password must be at least {MIN_PASSWORD_LENGTH} characters"
    if len(password.encode("utf-8")) > MAX_PASSWORD_BYTES:
        return f"Password must be at most {MAX_PASSWORD_BYTES} bytes"
    return None


def now() -> datetime:
    return datetime.now(timezone.utc)


def create_access_token(user_id: uuid.UUID, session_id: uuid.UUID) -> str:
    """Sign an access token.

    Carries the session id so a refresh token revoked at logout also
    invalidates access tokens issued from it once they are next checked.
    """
    issued = now()
    payload = {
        "sub": str(user_id),
        "sid": str(session_id),
        "type": ACCESS_TOKEN_TYPE,
        "iat": issued,
        "exp": issued + timedelta(minutes=settings.jwt_expiration_minutes),
    }
    return jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict | None:
    """Return the token's claims, or None if it is invalid or expired."""
    try:
        claims = jwt.decode(
            token, settings.secret_key, algorithms=[settings.jwt_algorithm]
        )
    except JWTError:
        return None

    if claims.get("type") != ACCESS_TOKEN_TYPE:
        return None
    if not claims.get("sub") or not claims.get("sid"):
        return None
    return claims


def generate_token() -> str:
    """A URL-safe secret for refresh, verification and reset tokens."""
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    """Hash an opaque token for storage.

    SHA-256 rather than bcrypt: these are 256 bits of entropy already, so key
    stretching buys nothing, and lookups must be fast and constant per request.
    """
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def tokens_match(token: str, token_hash: str) -> bool:
    return secrets.compare_digest(hash_token(token), token_hash)
