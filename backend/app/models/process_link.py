"""A hand-over from one process to another.

Where one process ends, another often begins: Accounts payable hands approved
invoices to the Payment run. That is a fact about the pair, so it is stored
once, between the two maps, and each of them draws its own end of it. Nothing
has to be kept in step, and the maps of the areas above can draw their arrows
from the same rows.

This is the sideways link. Going down a level is a different thing and lives
on the step that is opened up (``nodes.linked_map_id``).
"""
import uuid

from sqlalchemy import CheckConstraint, ForeignKey, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import TimestampMixin, UUIDMixin


class ProcessLink(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "process_links"
    __table_args__ = (
        UniqueConstraint("from_map_id", "to_map_id", name="uq_process_link_pair"),
        CheckConstraint("from_map_id <> to_map_id", name="ck_process_link_two_maps"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    #: The process that hands over. CASCADE: a hand-over to or from a process
    #: that no longer exists says nothing.
    from_map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    #: The process that picks it up.
    to_map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    #: What is handed over, in a few words: "Approved invoices".
    what: Mapped[str | None] = mapped_column(String(255), nullable=True)
