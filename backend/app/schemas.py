"""Pydantic request/response schemas."""
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class ProcessBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    description: str = ""
    level: int = Field(1, ge=1, le=5)
    parent_id: int | None = None


class ProcessCreate(ProcessBase):
    pass


class ProcessUpdate(BaseModel):
    """All fields optional — only supplied fields are changed."""

    name: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = None
    level: int | None = Field(None, ge=1, le=5)
    parent_id: int | None = None
    bpmn_xml: str | None = None


class ProcessSummary(ProcessBase):
    """Listing view — omits the (potentially large) BPMN XML."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: datetime
    updated_at: datetime


class ProcessDetail(ProcessSummary):
    """Full view including the BPMN diagram XML."""

    bpmn_xml: str
