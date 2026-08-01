"""ORM models for redworks.

For this vertical slice a Process holds its own metadata plus the full BPMN 2.0
diagram XML. Roles/swimlanes and decision points live inside that XML (bpmn-js
lanes and gateways), so they persist automatically with the diagram. The
`parent_id` self-reference supports the Level 1-5 drill-down described in the
README: a Level-N activity can link to a child Process one level deeper.
"""
from datetime import datetime, timezone

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Process(Base):
    __tablename__ = "processes"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="")
    # Process level 1-5 (level 1 is the "click level" / highest overview).
    level: Mapped[int] = mapped_column(Integer, default=1)
    # Self-reference for drill-down: a child process expands a parent activity.
    parent_id: Mapped[int | None] = mapped_column(
        ForeignKey("processes.id", ondelete="SET NULL"), nullable=True
    )
    # The full BPMN 2.0 XML produced by the bpmn-js modeler.
    bpmn_xml: Mapped[str] = mapped_column(Text, default="")

    created_at: Mapped[datetime] = mapped_column(DateTime, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=_utcnow, onupdate=_utcnow
    )

    parent: Mapped["Process | None"] = relationship(
        "Process",
        remote_side=[id],
        back_populates="children",
    )
    children: Mapped[list["Process"]] = relationship(
        "Process",
        back_populates="parent",
    )
