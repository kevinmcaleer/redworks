import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel

MapStatus = Literal["draft", "published", "archived"]


class ProcessMapCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str | None = None
    team_id: uuid.UUID | None = None
    parent_map_id: uuid.UUID | None = None
    #: The shelf it starts on. Null = unfiled, visible org-wide by role.
    space_id: uuid.UUID | None = None
    #: process | decision (Roadmap 19).
    artifact_type: Literal["process", "decision"] = "process"
    #: Number the name ("Untitled process 2") rather than refuse one in use.
    #: For a name nobody chose; a typed one is theirs to change.
    number_if_taken: bool = False


class ProcessMapUpdate(BaseModel):
    """Every field optional — only what is supplied is changed."""

    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    status: MapStatus | None = None
    show_numbering: bool | None = None
    team_id: uuid.UUID | None = None
    parent_map_id: uuid.UUID | None = None


class ProcessMapRead(ORMModel):
    id: uuid.UUID
    organization_id: uuid.UUID
    team_id: uuid.UUID | None
    parent_map_id: uuid.UUID | None
    #: On a future state, the process it proposes to replace.
    current_state_id: uuid.UUID | None = None
    created_by: uuid.UUID
    name: str
    description: str | None
    #: process | decision.
    artifact_type: str = "process"
    version: int
    status: str
    # Null until Create Diagram has run. The Discovery Map view checks it
    # before offering the button, and it marks the point after which outline
    # edits stop propagating on their own.
    diagram_generated_at: datetime | None
    # Whether activity numbers are drawn. Per blueprint, not per user: two
    # people discussing "step 4" need to be looking at the same thing.
    show_numbering: bool
    # The snapshot viewers see. Null means never published — and to viewers,
    # a never-published blueprint does not exist at all.
    published_snapshot_id: uuid.UUID | None = None
    #: The space it lives in. Null = unfiled, visible org-wide by role.
    space_id: uuid.UUID | None = None
    #: Its labels, for the Library and clickable filtering.
    tags: list[str] = []
    created_at: datetime
    updated_at: datetime


class StateRead(ORMModel):
    id: uuid.UUID
    name: str


class StatesRead(BaseModel):
    """A process as it is now and as it is proposed, as far as the caller may see."""

    current: StateRead | None = None
    future: StateRead | None = None
