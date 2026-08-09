from typing import TYPE_CHECKING

import uuid

from sqlalchemy import ForeignKey, String, text
from sqlalchemy.dialects.postgresql import UUID, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.base import UUIDMixin, TimestampMixin

if TYPE_CHECKING:
    from app.models.process_map import ProcessMap
    from app.models.node import Node


class Edge(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "edges"

    map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("process_maps.id"), nullable=False, index=True
    )
    source_node_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("nodes.id"), nullable=False, index=True
    )
    target_node_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("nodes.id"), nullable=False, index=True
    )

    label: Mapped[str | None] = mapped_column(String(255), nullable=True)
    edge_type: Mapped[str] = mapped_column(
        String(50), default="default", server_default=text("'default'"), nullable=False
    )
    waypoints: Mapped[list] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb"), nullable=False
    )

    # Which point on each element the line docks to — "left", "right", "top",
    # "bottom", or a named handle like a gateway's "yes". Columns rather than
    # keys inside ``waypoints``, which is a list of routing points: a docking
    # point is not a waypoint, and two lines may legitimately share one.
    #
    # Null means "wherever the renderer would put it", which is what every
    # line drawn before Roadmap 08 means.
    source_handle: Mapped[str | None] = mapped_column(String(50), nullable=True)
    target_handle: Mapped[str | None] = mapped_column(String(50), nullable=True)

    process_map: Mapped["ProcessMap"] = relationship(back_populates="edges")
    source_node: Mapped["Node"] = relationship(foreign_keys=[source_node_id])
    target_node: Mapped["Node"] = relationship(foreign_keys=[target_node_id])
