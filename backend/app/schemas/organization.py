import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field

from app.models import roles
from app.schemas.common import ORMModel

Role = Literal["editor", "contributor", "viewer"]


class OrganizationRead(ORMModel):
    id: uuid.UUID
    name: str
    slug: str
    created_at: datetime


class OrganizationChoice(BaseModel):
    """One organization the caller belongs to, for the switcher."""

    id: uuid.UUID
    name: str
    role: Role
    is_admin: bool
    is_current: bool


class OrganizationCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255, pattern=r"\S")


class OrganizationSwitch(BaseModel):
    organization_id: uuid.UUID


class OrganizationUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)


class MemberRead(BaseModel):
    """A member, flattened with the bits of their user an admin needs."""

    user_id: uuid.UUID
    email: str
    display_name: str | None
    role: Role
    is_admin: bool
    is_active: bool
    email_verified: bool
    joined_at: datetime


class MemberUpdate(BaseModel):
    role: Role | None = None
    is_admin: bool | None = None
    is_active: bool | None = None


class InviteRequest(BaseModel):
    email: EmailStr
    role: Role = roles.EDITOR
    is_admin: bool = False


class InvitationRead(BaseModel):
    id: uuid.UUID
    email: str
    role: str
    is_admin: bool
    status: str
    invited_by: uuid.UUID
    expires_at: datetime
    created_at: datetime


class AcceptInviteRequest(BaseModel):
    token: str = Field(min_length=1)


class InvitationPreview(BaseModel):
    """What the accept page shows before the user commits.

    Deliberately excludes anything about who else is in the organization —
    holding a link should not reveal a membership list.
    """

    organization_name: str
    email: str
    role: str
    valid: bool
