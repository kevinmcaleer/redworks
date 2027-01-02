"""What steps do to documents, and what is true of each document."""
import uuid
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, field_validator

Action = Literal["create", "update", "review", "approve", "use", "archive", "destroy"]
Ending = Literal["undecided", "archive_then_destroy", "archive_and_keep", "destroy"]
Part = Literal["accountable", "consulted", "informed"]
DocumentName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
]


class StepDocument(BaseModel):
    """One thing a step does to one document.

    ``document_id`` is left out for a document the client has only a name for;
    the save finds it on the organisation's list, or adds it.
    """

    document_id: uuid.UUID | None = None
    name: DocumentName
    action: Action
    status: str | None = Field(default=None, max_length=100)

    @field_validator("status")
    @classmethod
    def _blank_is_none(cls, value: str | None) -> str | None:
        return (value or "").strip() or None


class RolePart(BaseModel):
    role: DocumentName
    part: Part


class DocumentRead(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None
    needs_approval: bool
    ending: Ending
    keep_for: str | None
    template_url: str | None
    #: The parts given to roles by hand. The rest of the RACI is in the steps.
    roles: list[RolePart]


class DocumentStepRead(BaseModel):
    """One step that does something to a document, and where it is."""

    document_id: uuid.UUID
    action: Action
    status: str | None
    map_id: uuid.UUID
    node_id: uuid.UUID
    label: str
    role: str | None
    phase_id: uuid.UUID | None


class DocumentPhaseRead(BaseModel):
    id: uuid.UUID
    map_id: uuid.UUID
    name: str


class DocumentRegister(BaseModel):
    """Every document, and every step that touches one, in reading order."""

    can_edit: bool
    documents: list[DocumentRead]
    phases: list[DocumentPhaseRead]
    steps: list[DocumentStepRead]


class DocumentUpdate(BaseModel):
    """What is given is changed; what is left out stays as it is."""

    needs_approval: bool | None = None
    ending: Ending | None = None
    keep_for: str | None = Field(default=None, max_length=100)
    template_url: str | None = Field(default=None, max_length=2000)
    roles: list[RolePart] | None = Field(default=None, max_length=50)

    @field_validator("template_url")
    @classmethod
    def _web_address(cls, value: str | None) -> str | None:
        cleaned = (value or "").strip()
        if cleaned and not cleaned.lower().startswith(("https://", "http://")):
            raise ValueError("A template link starts with https:// or http://")
        return cleaned or None

    @field_validator("roles")
    @classmethod
    def _one_part_each(cls, value: list[RolePart] | None) -> list[RolePart] | None:
        names = [entry.role.lower() for entry in value or []]
        if len(names) != len(set(names)):
            raise ValueError("A role has one part in a document")
        if sum(entry.part == "accountable" for entry in value or []) > 1:
            raise ValueError("One role is accountable for a document")
        return value
