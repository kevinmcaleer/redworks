import uuid
from typing import Optional, TYPE_CHECKING

from sqlalchemy import Boolean, Float, ForeignKey, Integer, String, Text, text
from sqlalchemy.dialects.postgresql import UUID, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models import node_kinds
from app.models.base import UUIDMixin, TimestampMixin

if TYPE_CHECKING:
    from app.models.milestone import Milestone
    from app.models.process_map import ProcessMap
    from app.models.swimlane import Swimlane
    from app.models.improvement import ImprovementArea


class Node(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "nodes"

    map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("process_maps.id"), nullable=False, index=True
    )
    swimlane_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("swimlanes.id"), nullable=True, index=True
    )
    milestone_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        # A deleted milestone leaves its activities behind, unassigned. Losing
        # the work because the stage it sat in was dragged away would be a
        # surprising amount of damage for one gesture.
        ForeignKey("milestones.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    parent_node_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        # A child is a step *of* its parent, so it has no meaning without it.
        ForeignKey("nodes.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    linked_map_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        # A linked process is referenced, not contained: it is a process in its
        # own right and several parents may call it. So deleting it does not
        # delete the step that called it — the work still happens, and the map
        # should say its detail has gone missing rather than quietly demote it
        # to an ordinary task. See node_kinds.LINK_LOST.
        ForeignKey("process_maps.id", ondelete="SET NULL"),
        nullable=True,
    )
    attached_to_node_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        # A boundary event is something that can happen *while that work is
        # going on*, so it has no meaning without the work. Deleting the
        # activity takes its boundary events with it.
        ForeignKey("nodes.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )

    kind: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    subtype: Mapped[str] = mapped_column(String(50), nullable=False)
    label: Mapped[str | None] = mapped_column(String(500), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)

    #: The Documentation tab: the long-form explanation of this element, in
    #: Markdown. Separate from ``description`` — a one-line summary and a
    #: page of "how this actually works, and what to watch for" are different
    #: things, and folding them together would mean the list view showing a
    #: page or the documentation being a sentence.
    documentation: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Who does this work. A column rather than a corner of ``data`` because the
    # whole lane coupling pivots on it: generation groups by it, dragging into
    # a lane rewrites it, and typing a new one creates a lane. Roadmap 10 adds
    # the rest of an activity's properties; this one earns its place early.
    participant: Mapped[str | None] = mapped_column(String(255), nullable=True)

    # A number the modeller chose, overriding the one derived from flow order.
    # Free text rather than an integer: real numbering schemes look like "3a"
    # and "2.1", and forcing them into an int would mean refusing the ones
    # people actually use.
    custom_number: Mapped[str | None] = mapped_column(String(20), nullable=True)

    # The analysis colour (Roadmap 13). A column rather than a corner of
    # ``data`` because a colour is a classification the legend explains, the
    # snapshot preserves and Analyze reads — not renderer state.
    color: Mapped[str | None] = mapped_column(String(20), nullable=True)

    # Position within its milestone and parent, for the discovery map and the
    # outline. Distinct from position_x/y, which are diagram coordinates: the
    # same activity is third in its milestone *and* somewhere on a canvas.
    order_index: Mapped[int] = mapped_column(
        Integer, default=0, server_default=text("0"), nullable=False
    )

    position_x: Mapped[float] = mapped_column(Float, nullable=False)
    position_y: Mapped[float] = mapped_column(Float, nullable=False)
    width: Mapped[float | None] = mapped_column(Float, nullable=True)
    height: Mapped[float | None] = mapped_column(Float, nullable=True)

    # Held where the user put it, and left there by Reset Layout. Auto-layout
    # treats a pinned node as a fixed obstacle rather than something to place.
    pinned: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )

    data: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb"), nullable=False
    )

    process_map: Mapped["ProcessMap"] = relationship(
        back_populates="nodes", foreign_keys=[map_id]
    )
    swimlane: Mapped[Optional["Swimlane"]] = relationship(back_populates="nodes")
    milestone: Mapped[Optional["Milestone"]] = relationship(back_populates="nodes")
    parent: Mapped[Optional["Node"]] = relationship(
        back_populates="children",
        remote_side="Node.id",
        foreign_keys=[parent_node_id],
    )
    children: Mapped[list["Node"]] = relationship(
        back_populates="parent", foreign_keys=[parent_node_id]
    )
    attached_to: Mapped[Optional["Node"]] = relationship(
        remote_side="Node.id", foreign_keys=[attached_to_node_id]
    )
    linked_map: Mapped[Optional["ProcessMap"]] = relationship(foreign_keys=[linked_map_id])
    improvement_areas: Mapped[list["ImprovementArea"]] = relationship(back_populates="node")

    @property
    def is_activity(self) -> bool:
        """Whether the discovery map shows this node. See ``node_kinds``."""
        return node_kinds.is_activity(self.kind)

    @property
    def is_boundary_event(self) -> bool:
        return node_kinds.is_boundary(self.kind, self.subtype)
