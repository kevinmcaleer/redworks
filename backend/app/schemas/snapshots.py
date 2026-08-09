"""Snapshots and the revision trail, over the wire.

There is deliberately no update model here: a snapshot's content is immutable,
and the API offers no route that could change it — publish and restore act on
the map, never on the payload.
"""
import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class SnapshotCreate(BaseModel):
    #: Blank is allowed; the service names it "Version N".
    name: str = Field(default="", max_length=255)


class SnapshotRead(BaseModel):
    id: uuid.UUID
    map_id: uuid.UUID
    name: str
    #: The per-map sequence number — "Version 3" in the list.
    version: int
    schema_version: int
    created_by_label: str | None = None
    #: Whether this is the version viewers currently see.
    published: bool = False
    created_at: datetime


class RevisionRead(BaseModel):
    id: uuid.UUID
    actor_label: str
    change_type: str
    target_kind: str | None = None
    target_id: uuid.UUID | None = None
    target_label: str | None = None
    detail: str | None = None
    created_at: datetime


class RevisionPage(BaseModel):
    events: list[RevisionRead]
    #: How much history exists, so the panel can say "showing 100 of 1,240".
    total: int
