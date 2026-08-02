import uuid
from typing import Optional, TYPE_CHECKING

from sqlalchemy import Float, ForeignKey, String, Text, text
from sqlalchemy.dialects.postgresql import UUID, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.base import UUIDMixin, TimestampMixin

if TYPE_CHECKING:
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
    linked_map_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("process_maps.id"), nullable=True
    )

    type: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    label: Mapped[str | None] = mapped_column(String(500), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)

    position_x: Mapped[float] = mapped_column(Float, nullable=False)
    position_y: Mapped[float] = mapped_column(Float, nullable=False)
    width: Mapped[float | None] = mapped_column(Float, nullable=True)
    height: Mapped[float | None] = mapped_column(Float, nullable=True)

    data: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb"), nullable=False
    )

    process_map: Mapped["ProcessMap"] = relationship(
        back_populates="nodes", foreign_keys=[map_id]
    )
    swimlane: Mapped[Optional["Swimlane"]] = relationship(back_populates="nodes")
    linked_map: Mapped[Optional["ProcessMap"]] = relationship(foreign_keys=[linked_map_id])
    improvement_areas: Mapped[list["ImprovementArea"]] = relationship(back_populates="node")
