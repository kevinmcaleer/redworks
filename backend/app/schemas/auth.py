import uuid
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.schemas.common import ORMModel
from app.services.security import MIN_PASSWORD_LENGTH, password_problem


def _validate_password(value: str) -> str:
    problem = password_problem(value)
    if problem:
        raise ValueError(problem)
    return value


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=MIN_PASSWORD_LENGTH)
    display_name: str | None = Field(default=None, max_length=255)

    _check_password = field_validator("password")(_validate_password)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=1)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH)

    _check_password = field_validator("password")(_validate_password)


class VerifyEmailRequest(BaseModel):
    token: str = Field(min_length=1)


class CurrentUser(ORMModel):
    id: uuid.UUID
    email: str
    display_name: str | None
    avatar_url: str | None
    is_active: bool
    email_verified_at: datetime | None
    created_at: datetime

    # The caller's standing in their organization. The UI needs both to decide
    # what to offer — hiding an action a viewer cannot take is kinder than
    # letting them click it and read a 403. None when the account has no
    # membership, which only happens to data made out of band.
    organization_id: uuid.UUID | None = None
    organization_name: str | None = None
    role: str | None = None
    is_admin: bool = False

    @property
    def is_verified(self) -> bool:
        return self.email_verified_at is not None


class AuthResponse(BaseModel):
    """What a successful sign-in returns.

    No token appears in the body — it is in an httpOnly cookie the browser
    cannot read (issue #16). The CSRF token is returned so a client that
    prefers not to read cookies can still send the matching header.
    """

    user: CurrentUser
    csrf_token: str
    email_verified: bool


class MessageResponse(BaseModel):
    message: str
