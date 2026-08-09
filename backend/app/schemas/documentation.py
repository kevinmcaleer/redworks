"""The Documentation view's payload.

One recursive shape for activities because subprocess children are activities
too, and the document nests them exactly as the outline does.
"""
import uuid
from typing import Any

from pydantic import BaseModel, Field

from app.schemas.details import ProblemRead


class DocumentedActivity(BaseModel):
    id: uuid.UUID
    label: str
    subtype: str
    #: The activity number, as drawn on the diagram — custom if one was typed.
    number: str
    participant: str | None = None
    documentation: str | None = None
    properties: dict[str, Any] = Field(default_factory=dict)
    #: Work plus wait, in minutes. Derived, never stored.
    cycle_time: float | None = None
    problems: list[ProblemRead] = Field(default_factory=list)
    #: The notes docked to this activity on the diagram.
    annotations: list[str] = Field(default_factory=list)
    linked_map_id: uuid.UUID | None = None
    children: list["DocumentedActivity"] = Field(default_factory=list)


class DocumentedMilestone(BaseModel):
    id: uuid.UUID
    name: str
    color: str | None = None
    description: str | None = None
    documentation: str | None = None
    properties: dict[str, Any] = Field(default_factory=dict)
    problems: list[ProblemRead] = Field(default_factory=list)
    activities: list[DocumentedActivity] = Field(default_factory=list)


class DocumentationRead(BaseModel):
    map_id: uuid.UUID
    name: str
    description: str | None = None
    documentation: str | None = None
    properties: dict[str, Any] = Field(default_factory=dict)
    problems: list[ProblemRead] = Field(default_factory=list)
    milestones: list[DocumentedMilestone] = Field(default_factory=list)
    #: Activities in no milestone — usually ones added on the diagram.
    unassigned: list[DocumentedActivity] = Field(default_factory=list)
