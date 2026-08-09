from typing import TYPE_CHECKING

import uuid

from sqlalchemy import ForeignKey, Integer, String, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.base import UUIDMixin, TimestampMixin

if TYPE_CHECKING:
    from app.models.process_map import ProcessMap
    from app.models.node import Node


class Swimlane(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "swimlanes"
    __table_args__ = (
        # Deferred to commit. Reordering lanes rewrites a run of indices, and
        # every intermediate state of that rewrite has a duplicate in it; the
        # invariant that matters is that none is left when the save finishes.
        # Migration 005 makes the existing constraint deferrable for the same
        # reason: before it, a save deleted every lane first, so the question
        # never arose.
        UniqueConstraint(
            "map_id",
            "order_index",
            name="uq_swimlane_order",
            deferrable=True,
            initially="DEFERRED",
        ),
    )

    map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("process_maps.id"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str | None] = mapped_column(String(255), nullable=True)
    color: Mapped[str | None] = mapped_column(String(7), nullable=True)
    order_index: Mapped[int] = mapped_column(
        Integer, default=0, server_default=text("0"), nullable=False
    )

    process_map: Mapped["ProcessMap"] = relationship(back_populates="swimlanes")
    nodes: Mapped[list["Node"]] = relationship(back_populates="swimlane")
