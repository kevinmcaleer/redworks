import uuid
from typing import Optional, TYPE_CHECKING

from sqlalchemy import ForeignKey, String, Text, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.base import UUIDMixin, TimestampMixin

if TYPE_CHECKING:
    from app.models.process_map import ProcessMap
    from app.models.node import Node
    from app.models.user import User


class ImprovementArea(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "improvement_areas"

    map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("process_maps.id"), nullable=False, index=True
    )
    node_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("nodes.id"), nullable=True
    )
    created_by: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )

    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    priority: Mapped[str] = mapped_column(
        String(50), default="medium", server_default=text("'medium'"), nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(50), default="identified", server_default=text("'identified'"),
        nullable=False, index=True
    )

    process_map: Mapped["ProcessMap"] = relationship(back_populates="improvement_areas")
    node: Mapped[Optional["Node"]] = relationship(back_populates="improvement_areas")
    creator: Mapped["User"] = relationship()
