import uuid
from datetime import datetime
from typing import Optional, TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.base import UUIDMixin, TimestampMixin

if TYPE_CHECKING:
    from app.models.organization import Organization
    from app.models.team import Team
    from app.models.user import User
    from app.models.swimlane import Swimlane
    from app.models.milestone import Milestone
    from app.models.node import Node
    from app.models.edge import Edge
    from app.models.improvement import ImprovementArea


class ProcessMap(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "process_maps"
    __table_args__ = (
        UniqueConstraint("organization_id", "name", name="uq_map_org_name"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("organizations.id"), nullable=False, index=True
    )
    team_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("teams.id"), nullable=True
    )
    parent_map_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("process_maps.id"), nullable=True, index=True
    )
    # The process this one proposes to replace: set on a future state, null on
    # everything else. Unique, so "the future state" of a process is one thing.
    # SET NULL: a proposal outlives the record of how things used to be.
    current_state_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="SET NULL"),
        nullable=True,
        unique=True,
    )
    # The shelf this blueprint lives on (Roadmap 14). Null means unfiled —
    # visible to the whole organisation by role alone, which is also what every
    # blueprint was before spaces existed. SET NULL: deleting a space must
    # never delete the work in it (the service refuses non-empty deletes; the
    # constraint is the backstop).
    space_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("spaces.id", ondelete="SET NULL", use_alter=True),
        nullable=True,
        index=True,
    )
    created_by: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Which artifact this is (Roadmap 19): a process blueprint, or a decision.
    # One discriminator rather than a second table, because everything else —
    # spaces, snapshots, publishing, comments, search — applies identically.
    artifact_type: Mapped[str] = mapped_column(
        String(20), default="process", server_default=text("'process'"), nullable=False
    )

    #: The Documentation tab: the long-form explanation of this element, in
    #: Markdown. Separate from ``description`` — a one-line summary and a
    #: page of "how this actually works, and what to watch for" are different
    #: things, and folding them together would mean the list view showing a
    #: page or the documentation being a sentence.
    documentation: Mapped[str | None] = mapped_column(Text, nullable=True)

    version: Mapped[int] = mapped_column(
        Integer, default=1, server_default=text("1"), nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(50), default="draft", server_default=text("'draft'"), nullable=False
    )
    # When Create Diagram was last run. Null means the diagram has never been
    # generated, which is what the Discovery Map view offers the button for.
    # It also marks the moment after which outline edits stop propagating —
    # see the one-directional sync stance in design/epic.md.
    diagram_generated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Whether activity numbers are drawn. Per blueprint rather than per user:
    # numbering is something a process either uses or does not, and two people
    # discussing "step 4" need to be looking at the same thing.
    show_numbering: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    # The roles down the side of the process map, top first, as somebody dragged
    # them. "" is the lane of steps nobody is named for. Roles it does not
    # mention follow in the order the process mentions them.
    lane_order: Mapped[list[str]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb"), nullable=False
    )
    # What the Procedure view says before the first step: purpose, when, needs,
    # owner and check_by. The instructions are in each step's ``data``.
    procedure: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb"), nullable=False
    )
    # The snapshot viewers see. Null means never published, and a blueprint
    # that was never published is entirely invisible to viewers — list, reads
    # and API alike. SET NULL rather than CASCADE so deleting a snapshot can
    # never take the map with it (the API refuses to delete a published one).
    published_snapshot_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("snapshots.id", ondelete="SET NULL", use_alter=True),
        nullable=True,
    )

    organization: Mapped["Organization"] = relationship(back_populates="process_maps")
    team: Mapped[Optional["Team"]] = relationship(back_populates="process_maps")
    parent_map: Mapped[Optional["ProcessMap"]] = relationship(
        remote_side="ProcessMap.id", backref="child_maps", foreign_keys=[parent_map_id]
    )
    creator: Mapped["User"] = relationship()
    swimlanes: Mapped[list["Swimlane"]] = relationship(back_populates="process_map")
    milestones: Mapped[list["Milestone"]] = relationship(back_populates="process_map")
    nodes: Mapped[list["Node"]] = relationship(
        back_populates="process_map", foreign_keys="Node.map_id"
    )
    edges: Mapped[list["Edge"]] = relationship(back_populates="process_map")
    improvement_areas: Mapped[list["ImprovementArea"]] = relationship(back_populates="process_map")
