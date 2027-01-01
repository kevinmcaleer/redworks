"""The whole organisation at a glance, and the hand-overs between processes."""
import uuid
from typing import Literal

from pydantic import BaseModel, Field


class AreaRead(BaseModel):
    id: uuid.UUID
    parent_id: uuid.UUID | None = None
    name: str
    #: What the caller may do here, so the page offers only what will work.
    can_add: bool = False
    can_manage: bool = False


class AreaCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    parent_id: uuid.UUID | None = None


class AreaOrder(BaseModel):
    """Every area in one place, first to last."""

    parent_id: uuid.UUID | None = None
    area_ids: list[uuid.UUID]


class LandscapeProcessRead(BaseModel):
    id: uuid.UUID
    name: str
    area_id: uuid.UUID | None = None
    #: The process this one is a step of, when it is the level below a step.
    parent_map_id: uuid.UUID | None = None
    #: Sums from the working version. Null for a viewer, who never sees it.
    steps: int | None = None
    roles: int | None = None
    pain_points: int | None = None
    systems: list[str] = Field(default_factory=list)


class ProcessLinkRead(BaseModel):
    id: uuid.UUID
    from_map_id: uuid.UUID
    to_map_id: uuid.UUID
    what: str | None = None


class LandscapeRead(BaseModel):
    organization_name: str
    #: Whether the caller may add areas and processes at the top.
    can_add: bool = False
    areas: list[AreaRead]
    processes: list[LandscapeProcessRead]
    links: list[ProcessLinkRead]


class ProcessLinkCreate(BaseModel):
    #: ``out``: this process hands over to the other. ``in``: it picks up from it.
    direction: Literal["out", "in"]
    other_map_id: uuid.UUID
    what: str | None = Field(default=None, max_length=255)


class ProcessLinkUpdate(BaseModel):
    what: str | None = Field(default=None, max_length=255)


class MapBelowCreate(BaseModel):
    """The step a lower-level map is made for."""

    name: str = Field(default="", max_length=500)
