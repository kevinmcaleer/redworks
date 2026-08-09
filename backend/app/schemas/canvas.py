import uuid
from datetime import datetime

from pydantic import BaseModel, Field, model_validator

from app.models import node_kinds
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


# --------------------------------------------------------------- milestones


class MilestoneCreate(BaseModel):
    # Empty is allowed, because the discovery map lets you create a stage and
    # name it afterwards — and the diagram carries milestones through on every
    # save. Requiring a name here meant an unnamed stage made the whole diagram
    # unsaveable, from a view that does not even show milestones.
    name: str = Field(default="", max_length=255)
    color: str | None = Field(default=None, max_length=7)
    order_index: int = 0


class MilestoneUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=255)
    color: str | None = Field(default=None, max_length=7)
    order_index: int | None = None


class MilestoneRead(ORMModel):
    id: uuid.UUID
    map_id: uuid.UUID
    name: str
    color: str | None
    order_index: int
    created_at: datetime
    updated_at: datetime


# -------------------------------------------------------------------- nodes


def _check_kind_and_subtype(kind: str | None, subtype: str | None) -> None:
    """Reject a pair the vocabulary does not define.

    Writes are strict while reads are not: a stored value from a future version
    should still render (as a plain activity), but a typo arriving over the API
    should be a 422 rather than a node nobody can see the shape of.
    """
    if kind is None and subtype is None:
        return
    if kind is None or subtype is None:
        raise ValueError("kind and subtype must be given together")
    if not node_kinds.is_valid(kind, subtype):
        allowed = ", ".join(node_kinds.SUBTYPES.get(kind, ())) or "none"
        raise ValueError(
            f"{subtype!r} is not a subtype of {kind!r}. Allowed: {allowed}"
        )


class NodeCreate(BaseModel):
    kind: str = Field(min_length=1, max_length=50)
    subtype: str = Field(min_length=1, max_length=50)
    label: str | None = Field(default=None, max_length=500)
    description: str | None = None
    participant: str | None = Field(default=None, max_length=255)
    # Free text: real numbering schemes look like "3a" and "2.1".
    custom_number: str | None = Field(default=None, max_length=20)
    #: The analysis colour the legend explains.
    color: str | None = Field(default=None, max_length=20)
    position_x: float
    position_y: float
    width: float | None = None
    height: float | None = None
    order_index: int = 0
    pinned: bool = False
    swimlane_id: uuid.UUID | None = None
    milestone_id: uuid.UUID | None = None
    parent_node_id: uuid.UUID | None = None
    attached_to_node_id: uuid.UUID | None = None
    linked_map_id: uuid.UUID | None = None
    data: dict = Field(default_factory=dict)

    @model_validator(mode="after")
    def _validate_vocabulary(self) -> "NodeCreate":
        _check_kind_and_subtype(self.kind, self.subtype)
        return self


class NodeUpdate(BaseModel):
    kind: str | None = Field(default=None, min_length=1, max_length=50)
    subtype: str | None = Field(default=None, min_length=1, max_length=50)
    label: str | None = Field(default=None, max_length=500)
    description: str | None = None
    participant: str | None = Field(default=None, max_length=255)
    custom_number: str | None = Field(default=None, max_length=20)
    color: str | None = Field(default=None, max_length=20)
    position_x: float | None = None
    position_y: float | None = None
    width: float | None = None
    height: float | None = None
    order_index: int | None = None
    pinned: bool | None = None
    swimlane_id: uuid.UUID | None = None
    milestone_id: uuid.UUID | None = None
    parent_node_id: uuid.UUID | None = None
    attached_to_node_id: uuid.UUID | None = None
    linked_map_id: uuid.UUID | None = None
    data: dict | None = None

    @model_validator(mode="after")
    def _validate_vocabulary(self) -> "NodeUpdate":
        _check_kind_and_subtype(self.kind, self.subtype)
        return self


class NodeRead(ORMModel):
    id: uuid.UUID
    map_id: uuid.UUID
    swimlane_id: uuid.UUID | None
    milestone_id: uuid.UUID | None
    parent_node_id: uuid.UUID | None
    attached_to_node_id: uuid.UUID | None
    linked_map_id: uuid.UUID | None
    kind: str
    subtype: str
    label: str | None
    description: str | None
    participant: str | None
    custom_number: str | None
    color: str | None = None
    position_x: float
    position_y: float
    width: float | None
    height: float | None
    order_index: int
    pinned: bool
    data: dict
    #: How many problems are recorded against this element, so the canvas can
    #: mark it. Counted on load rather than stored: a stored count is a second
    #: answer that goes stale the moment a problem is added or resolved.
    problem_count: int = 0
    documentation: str | None = None
    created_at: datetime
    updated_at: datetime


# -------------------------------------------------------------------- edges


class EdgeCreate(BaseModel):
    source_node_id: uuid.UUID
    target_node_id: uuid.UUID
    label: str | None = Field(default=None, max_length=255)
    edge_type: str = Field(default="default", max_length=50)
    waypoints: list = Field(default_factory=list)
    # Which point on each element the line docks to. Null means "wherever the
    # renderer would put it", which is what every pre-Roadmap-08 line means.
    source_handle: str | None = Field(default=None, max_length=50)
    target_handle: str | None = Field(default=None, max_length=50)


class EdgeUpdate(BaseModel):
    source_node_id: uuid.UUID | None = None
    target_node_id: uuid.UUID | None = None
    label: str | None = Field(default=None, max_length=255)
    edge_type: str | None = Field(default=None, max_length=50)
    waypoints: list | None = None
    source_handle: str | None = Field(default=None, max_length=50)
    target_handle: str | None = Field(default=None, max_length=50)


class EdgeRead(ORMModel):
    id: uuid.UUID
    map_id: uuid.UUID
    source_node_id: uuid.UUID
    target_node_id: uuid.UUID
    label: str | None
    edge_type: str
    waypoints: list
    source_handle: str | None
    target_handle: str | None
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
    milestone_local_id: str | None = Field(
        default=None,
        description="Local id of a milestone in this same payload. Takes "
        "precedence over milestone_id.",
    )
    parent_local_id: str | None = Field(
        default=None,
        description="Local id of this node's parent in the outline, in this "
        "same payload. Takes precedence over parent_node_id.",
    )
    attached_to_local_id: str | None = Field(
        default=None,
        description="Local id of the activity a boundary event sits on, in "
        "this same payload. Takes precedence over attached_to_node_id.",
    )


class CanvasEdge(BaseModel):
    local_id: str = Field(min_length=1)
    source_local_id: str = Field(min_length=1)
    target_local_id: str = Field(min_length=1)
    label: str | None = Field(default=None, max_length=255)
    edge_type: str = Field(default="default", max_length=50)
    waypoints: list = Field(default_factory=list)
    source_handle: str | None = Field(default=None, max_length=50)
    target_handle: str | None = Field(default=None, max_length=50)


class CanvasSwimlane(SwimlaneCreate):
    local_id: str = Field(min_length=1)


class CanvasMilestone(MilestoneCreate):
    local_id: str = Field(min_length=1)


class CanvasSave(BaseModel):
    version: int = Field(
        ge=1,
        description="Version the client last read. A mismatch means someone "
        "else saved first and the request is rejected with 409.",
    )
    swimlanes: list[CanvasSwimlane] = Field(default_factory=list)
    milestones: list[CanvasMilestone] = Field(default_factory=list)
    nodes: list[CanvasNode] = Field(default_factory=list)
    edges: list[CanvasEdge] = Field(default_factory=list)


class CanvasSaveResult(BaseModel):
    map_id: uuid.UUID
    version: int = Field(description="The new version after this save.")
    swimlane_ids: dict[str, uuid.UUID] = Field(
        description="local_id -> persisted id"
    )
    milestone_ids: dict[str, uuid.UUID] = Field(
        default_factory=dict, description="local_id -> persisted id"
    )
    node_ids: dict[str, uuid.UUID] = Field(description="local_id -> persisted id")
    edge_ids: dict[str, uuid.UUID] = Field(description="local_id -> persisted id")


class GridGeometry(BaseModel):
    """The dimensions auto-layout works in.

    Sent with the canvas rather than duplicated as constants in the editor.
    The client has to snap to the same grid the server lays out on, and two
    copies of these numbers would eventually disagree by a few pixels in a way
    nobody would think to test.
    """

    column_width: float
    lane_height: float
    node_width: float
    node_height: float
    stack_spacing: float
    event_size: float


class CanvasRead(BaseModel):
    """The whole canvas in one response, for loading a map into the editor."""

    map_id: uuid.UUID
    version: int
    grid: GridGeometry
    swimlanes: list[SwimlaneRead]
    milestones: list[MilestoneRead]
    nodes: list[NodeRead]
    edges: list[EdgeRead]


class SubprocessCreate(BaseModel):
    """A selection to fold into one subprocess.

    ``label`` is optional because the server can name it after the first step
    it contains, which is a better starting point than "Subprocess" and one
    less thing to type before the diagram reads correctly.
    """

    node_ids: list[uuid.UUID] = Field(min_length=2)
    label: str | None = Field(default=None, max_length=500)


class CallerRead(BaseModel):
    """A step in another map that calls this one.

    Named for what it is rather than "parent": a linked process has no single
    parent, which is exactly why it is linked rather than nested.
    """

    map_id: uuid.UUID
    map_name: str
    node_id: uuid.UUID
    node_label: str | None
