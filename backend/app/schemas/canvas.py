import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel

# ---------------------------------------------------------------- swimlanes


class SwimlaneCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    role: str | None = Field(default=None, max_length=255)
    color: str | None = Field(default=None, max_length=7)
    order_index: int = 0


class SwimlaneUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    role: str | None = Field(default=None, max_length=255)
    color: str | None = Field(default=None, max_length=7)
    order_index: int | None = None


class SwimlaneRead(ORMModel):
    id: uuid.UUID
    map_id: uuid.UUID
    name: str
    role: str | None
    color: str | None
    order_index: int
    created_at: datetime
    updated_at: datetime


# -------------------------------------------------------------------- nodes


class NodeCreate(BaseModel):
    type: str = Field(min_length=1, max_length=50)
    label: str | None = Field(default=None, max_length=500)
    description: str | None = None
    position_x: float
    position_y: float
    width: float | None = None
    height: float | None = None
    swimlane_id: uuid.UUID | None = None
    linked_map_id: uuid.UUID | None = None
    data: dict = Field(default_factory=dict)


class NodeUpdate(BaseModel):
    type: str | None = Field(default=None, min_length=1, max_length=50)
    label: str | None = Field(default=None, max_length=500)
    description: str | None = None
    position_x: float | None = None
    position_y: float | None = None
    width: float | None = None
    height: float | None = None
    swimlane_id: uuid.UUID | None = None
    linked_map_id: uuid.UUID | None = None
    data: dict | None = None


class NodeRead(ORMModel):
    id: uuid.UUID
    map_id: uuid.UUID
    swimlane_id: uuid.UUID | None
    linked_map_id: uuid.UUID | None
    type: str
    label: str | None
    description: str | None
    position_x: float
    position_y: float
    width: float | None
    height: float | None
    data: dict
    created_at: datetime
    updated_at: datetime


# -------------------------------------------------------------------- edges


class EdgeCreate(BaseModel):
    source_node_id: uuid.UUID
    target_node_id: uuid.UUID
    label: str | None = Field(default=None, max_length=255)
    edge_type: str = Field(default="default", max_length=50)
    waypoints: list = Field(default_factory=list)


class EdgeUpdate(BaseModel):
    source_node_id: uuid.UUID | None = None
    target_node_id: uuid.UUID | None = None
    label: str | None = Field(default=None, max_length=255)
    edge_type: str | None = Field(default=None, max_length=50)
    waypoints: list | None = None


class EdgeRead(ORMModel):
    id: uuid.UUID
    map_id: uuid.UUID
    source_node_id: uuid.UUID
    target_node_id: uuid.UUID
    label: str | None
    edge_type: str
    waypoints: list
    created_at: datetime
    updated_at: datetime


# ------------------------------------------------------------- bulk canvas

# The canvas save is a full replace, so client-side element ids are meaningless
# to the server. Instead the payload carries its own local ids and the server
# returns the mapping it assigned, letting the client reconcile in one round
# trip. Edges reference nodes by those same local ids.


class CanvasNode(NodeCreate):
    local_id: str = Field(
        min_length=1,
        description="Client-side id, unique within this payload. Edges and "
        "swimlane references use it.",
    )
    swimlane_local_id: str | None = Field(
        default=None,
        description="Local id of a swimlane in this same payload. Takes "
        "precedence over swimlane_id.",
    )


class CanvasEdge(BaseModel):
    local_id: str = Field(min_length=1)
    source_local_id: str = Field(min_length=1)
    target_local_id: str = Field(min_length=1)
    label: str | None = Field(default=None, max_length=255)
    edge_type: str = Field(default="default", max_length=50)
    waypoints: list = Field(default_factory=list)


class CanvasSwimlane(SwimlaneCreate):
    local_id: str = Field(min_length=1)


class CanvasSave(BaseModel):
    version: int = Field(
        ge=1,
        description="Version the client last read. A mismatch means someone "
        "else saved first and the request is rejected with 409.",
    )
    swimlanes: list[CanvasSwimlane] = Field(default_factory=list)
    nodes: list[CanvasNode] = Field(default_factory=list)
    edges: list[CanvasEdge] = Field(default_factory=list)


class CanvasSaveResult(BaseModel):
    map_id: uuid.UUID
    version: int = Field(description="The new version after this save.")
    swimlane_ids: dict[str, uuid.UUID] = Field(
        description="local_id -> persisted id"
    )
    node_ids: dict[str, uuid.UUID] = Field(description="local_id -> persisted id")
    edge_ids: dict[str, uuid.UUID] = Field(description="local_id -> persisted id")


class CanvasRead(BaseModel):
    """The whole canvas in one response, for loading a map into the editor."""

    map_id: uuid.UUID
    version: int
    swimlanes: list[SwimlaneRead]
    nodes: list[NodeRead]
    edges: list[EdgeRead]
