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

    #: Which element has the problem. A node through ``node_id`` since Roadmap
    #: 01; a milestone or the process itself through these, so that "the
    #: Ordering stage is where everything stalls" is recordable — which it was
    #: not when only activities could carry a problem.
    target_kind: Mapped[str | None] = mapped_column(String(20), nullable=True)
    target_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True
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
    #: How bad it is when it happens, and how often it happens. Two questions,
    #: not one: a daily annoyance and a rare catastrophe are both worth fixing,
    #: for different reasons, and a single priority cannot say which this is.
    #: ``priority`` predates them and stays as the triage answer.
    severity: Mapped[str | None] = mapped_column(String(20), nullable=True)
    frequency: Mapped[str | None] = mapped_column(String(20), nullable=True)

    #: On a copied map, the problem this one was copied from. It is how a future
    #: state says which of today's problems it deals with.
    copied_from_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("improvement_areas.id", ondelete="SET NULL"),
        nullable=True,
    )

    process_map: Mapped["ProcessMap"] = relationship(back_populates="improvement_areas")
    node: Mapped[Optional["Node"]] = relationship(back_populates="improvement_areas")
    creator: Mapped["User"] = relationship()
