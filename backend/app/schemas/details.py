"""The Details dialog's payloads.

Deliberately one shape for all three target kinds. An activity, a milestone and
a process are asked the same questions, so a client that can document one can
document the others without knowing which it has.
"""
import uuid
from typing import Any

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel


class PropertyDefinitionRead(ORMModel):
    id: uuid.UUID
    key: str
    label: str
    value_type: str
    group_name: str
    help_text: str | None
    order_index: int
    #: A swatch for the property's values. Only custom definitions carry one.
    color: str | None = None
    #: Values restricted to the glossary-defined set for this key.
    enumerated: bool = False
    #: Null for the predefined set; the owning organisation otherwise.
    organization_id: uuid.UUID | None = None


class AdminPropertyDefinitionRead(PropertyDefinitionRead):
    """The admin page's view: it alone still sees what has been hidden."""

    hidden: bool = False


class PropertyDefinitionCreate(BaseModel):
    label: str = Field(min_length=1, max_length=100)
    #: text or number — see ``properties_service.CUSTOM_VALUE_TYPES``.
    value_type: str
    #: The tooltip shown beside the field.
    help_text: str | None = Field(default=None, max_length=500)
    color: str | None = Field(default=None, max_length=20)
    enumerated: bool = False


class PropertyDefinitionUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=100)
    help_text: str | None = Field(default=None, max_length=500)
    color: str | None = Field(default=None, max_length=20)
    enumerated: bool | None = None
    #: The one change that applies to predefined properties too.
    hidden: bool | None = None


class ProblemRead(BaseModel):
    id: uuid.UUID
    title: str
    description: str | None = None
    #: How bad it is when it happens, and how often. Two questions, because a
    #: daily annoyance and a rare catastrophe are both worth fixing for
    #: different reasons.
    severity: str | None = None
    frequency: str | None = None
    priority: str
    status: str
    #: On a copied map, the problem this one was copied from.
    copied_from_id: uuid.UUID | None = None


class ProblemCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    description: str | None = None
    severity: str | None = None
    frequency: str | None = None


class ProblemUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    severity: str | None = None
    frequency: str | None = None
    status: str | None = None
    priority: str | None = None


class AttachmentRead(BaseModel):
    id: uuid.UUID
    kind: str
    name: str
    url: str | None = None
    content_type: str | None = None
    size_bytes: int | None = None
    #: True when it arrived by being pasted into the documentation editor. It
    #: is an attachment either way; the tab says where it came from.
    embedded: bool = False


class LinkCreate(BaseModel):
    name: str = Field(default="", max_length=255)
    url: str = Field(min_length=1)


class DetailsRead(BaseModel):
    target_kind: str
    target_id: uuid.UUID
    name: str
    #: Keyed by property key. A list property holds a list even with one entry;
    #: an unanswered question is absent rather than blank.
    properties: dict[str, Any]
    #: Work plus wait, in minutes. Derived on read, never stored: a stored
    #: total would be a third number able to disagree with the two it came from.
    cycle_time: float | None = None
    documentation: str | None = None
    problems: list[ProblemRead] = Field(default_factory=list)
    attachments: list[AttachmentRead] = Field(default_factory=list)


class DetailsUpdate(BaseModel):
    """What the dialog changed.

    Both fields are optional and absence means "leave alone" — the dialog may
    be showing one tab, and saving it must not empty the others. Sending
    ``documentation: null`` explicitly is how it gets cleared.
    """

    properties: dict[str, Any] | None = None
    documentation: str | None = None


class QuotaRead(BaseModel):
    used_bytes: int
    limit_bytes: int
    remaining_bytes: int
