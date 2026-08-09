import uuid
from typing import TYPE_CHECKING

from sqlalchemy import ForeignKey, Integer, String, Text, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.base import UUIDMixin, TimestampMixin

if TYPE_CHECKING:
    from app.models.node import Node
    from app.models.process_map import ProcessMap


class Milestone(Base, UUIDMixin, TimestampMixin):
    """A stage of a process — the columns of the discovery map.

    Milestones answer "where in the process are we", swimlanes answer "who does
    it". They are deliberately separate tables rather than one ordered grouping
    with an axis flag: a process has both at once, and an activity belongs to
    one of each.
    """

    __tablename__ = "milestones"
    __table_args__ = (
        # Deferred for the same reason as ``uq_swimlane_order``: a drag-reorder
        # rewrites a run of indices and passes through duplicates on the way.
        UniqueConstraint(
            "map_id",
            "order_index",
            name="uq_milestone_order",
            deferrable=True,
            initially="DEFERRED",
        ),
    )

    map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    color: Mapped[str | None] = mapped_column(String(7), nullable=True)

    #: A milestone documents exactly as an activity does — Blueworks treats a
    #: stage as a first-class documentation carrier, and "the Ordering stage
    #: takes three days" is a fact about the process worth recording somewhere
    #: other than in a note on one of its steps.
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    documentation: Mapped[str | None] = mapped_column(Text, nullable=True)
    order_index: Mapped[int] = mapped_column(
        Integer, default=0, server_default=text("0"), nullable=False
    )

    process_map: Mapped["ProcessMap"] = relationship(back_populates="milestones")
    nodes: Mapped[list["Node"]] = relationship(back_populates="milestone")
