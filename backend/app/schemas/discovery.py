"""The discovery map: a process as milestones and the activities under them.

The same activities the process diagram holds, seen as an outline rather than a
graph. Only ``kind == activity`` nodes appear here — gateways and events belong
to the diagram, which is why saving an outline may not delete them.

Order is positional. The client sends the lists in the order it displays and
the server derives ``order_index`` from that, so there is no way for the two to
disagree about what "third" means.
"""
import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, model_validator

from app.models import node_kinds
from app.schemas.details import ProblemRead
from app.schemas.document import StepDocument

# A guard, not a design limit. Real processes nest two or three deep; anything
# approaching this is a runaway client, and recursion has to stop somewhere
# before it stops in the database driver.
MAX_DEPTH = 10


class DiscoveryActivity(BaseModel):
    """One activity, with the activities that are steps of it.

    ``id`` absent means new. Present means "this existing node, moved and
    relabelled as described" — which is how a save keeps diagram positions and
    edges that the outline knows nothing about.

    ``local_id`` is the client's own handle, echoed back in the save result. It
    is what lets the editor learn the id of something it has just captured
    without adopting the server's whole answer — which would throw away
    anything typed while the save was in flight.
    """

    id: uuid.UUID | None = None
    local_id: str | None = Field(default=None, max_length=100)
    label: str = Field(default="", max_length=500)
    description: str | None = None
    # Who does the work. Captured in the outline because that is where it is
    # known, and read by Create Diagram to derive the swimlanes.
    participant: str | None = Field(default=None, max_length=255)
    #: What it is done in. Left out of a save, a step keeps the systems it has.
    systems: list[Annotated[str, Field(max_length=255)]] | None = None
    #: What it does to which documents. Left out, a step keeps the ones it has.
    documents: list[StepDocument] | None = Field(default=None, max_length=50)
    subtype: str = Field(default=node_kinds.NORMAL, max_length=50)
    linked_map_id: uuid.UUID | None = None
    data: dict = Field(default_factory=dict)
    children: list["DiscoveryActivity"] = Field(default_factory=list)

    @model_validator(mode="after")
    def _validate_subtype(self) -> "DiscoveryActivity":
        if not node_kinds.is_valid(node_kinds.ACTIVITY, self.subtype):
            allowed = ", ".join(node_kinds.SUBTYPES[node_kinds.ACTIVITY])
            raise ValueError(f"{self.subtype!r} is not an activity subtype. Allowed: {allowed}")
        return self


class DiscoveryMilestone(BaseModel):
    id: uuid.UUID | None = None
    local_id: str | None = Field(default=None, max_length=100)
    name: str = Field(default="", max_length=255)
    color: str | None = Field(default=None, max_length=7)
    activities: list[DiscoveryActivity] = Field(default_factory=list)


def _depth(activities: list[DiscoveryActivity], level: int = 1) -> int:
    if not activities:
        return level - 1
    return max(_depth(child.children, level + 1) for child in activities)


class Procedure(BaseModel):
    """What somebody following the process reads before the first step."""

    purpose: str = Field(default="", max_length=2000)
    when: str = Field(default="", max_length=2000)
    needs: str = Field(default="", max_length=2000)
    owner: str = Field(default="", max_length=255)
    #: When somebody should next make sure it is still right.
    check_by: date | None = None
    #: What sets the process off: "" is somebody deciding to start it.
    start_kind: Literal["", "message", "timer"] = ""
    #: What the start and end circles are called on the process map.
    start_name: str = Field(default="", max_length=255)
    end_name: str = Field(default="", max_length=255)
    #: Who outside the organisation sends what starts it.
    start_party: str = Field(default="", max_length=255)


class DiscoverySave(BaseModel):
    version: int = Field(
        ge=1,
        description="Version the client last read. A mismatch means someone "
        "else saved first and the request is rejected with 409.",
    )
    milestones: list[DiscoveryMilestone] = Field(default_factory=list)
    unassigned: list[DiscoveryActivity] = Field(
        default_factory=list,
        description="Activities in no milestone — usually ones added on the "
        "diagram. They are sent back so a save cannot silently delete work "
        "the outline never showed.",
    )
    #: The lanes of the process map, top first. "" is the lane with no role.
    #: Left out of a save, the map keeps the order it has.
    lane_order: list[Annotated[str, Field(max_length=255)]] | None = Field(
        default=None, max_length=500
    )
    #: Left out of a save, the map keeps what it has.
    procedure: Procedure | None = None

    @model_validator(mode="after")
    def _validate_depth(self) -> "DiscoverySave":
        deepest = max(
            [_depth(m.activities) for m in self.milestones] + [_depth(self.unassigned)],
            default=0,
        )
        if deepest > MAX_DEPTH:
            raise ValueError(f"Activities are nested {deepest} deep; the limit is {MAX_DEPTH}")
        return self


class DiscoveryRead(BaseModel):
    """The outline as stored. Every id is populated."""

    map_id: uuid.UUID
    version: int
    milestones: list[DiscoveryMilestone]
    unassigned: list[DiscoveryActivity]
    updated_at: datetime | None = None
    lane_order: list[str] = Field(default_factory=list)
    procedure: Procedure = Field(default_factory=Procedure)
    #: The diagram has shapes or lines the outline cannot describe, so drawing
    #: one from the outline would leave some of it out.
    hand_drawn: bool = False
    #: What goes wrong, by step id. Working version only.
    problems: dict[uuid.UUID, list[ProblemRead]] = Field(default_factory=dict)


class DiscoverySaveResult(DiscoveryRead):
    """What was stored, plus the ids assigned to what was newly captured.

    The outline comes back in full because it is small and a client that has
    stopped typing can simply adopt it. One that has *not* stopped typing uses
    the mappings instead: they name the new ids without touching anything else,
    so a keystroke that landed mid-save is not undone by its response.
    """

    milestone_ids: dict[str, uuid.UUID] = Field(
        default_factory=dict, description="local_id -> persisted id"
    )
    activity_ids: dict[str, uuid.UUID] = Field(
        default_factory=dict, description="local_id -> persisted id"
    )
