"""Snapshots, publishing and the revision trail.

A snapshot is the whole blueprint, serialised: not a diff, not a pointer, but
everything a reader needs to show the process as it was — milestones, lanes,
nodes, edges, properties, documentation. Immutable once written, because a
version that can change is not a version.

The payload carries ``schema_version`` so later chunks can extend it without
stranding what was already published: readers upgrade old payloads on the way
in (see ``app.services.snapshots``), and a payload newer than the reader is
refused rather than misread.
"""
import uuid
from typing import Final

from sqlalchemy import ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import TimestampMixin, UUIDMixin


class Snapshot(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "snapshots"

    map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    #: The per-map sequence number — "Version 3" in the list. Assigned at
    #: creation and never reused, so labels stay stable when one is deleted.
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    schema_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False)


#: What a revision event says happened. Coarse on bulk saves (a canvas save is
#: one event) and element-level where the API is element-scoped, because an
#: audit trail that invented per-element detail it could not attribute would
#: be worse than one that is honest about its grain.
MAP_CREATED: Final = "map.created"
MAP_UPDATED: Final = "map.updated"
MAP_ARCHIVED: Final = "map.archived"
MAP_UNARCHIVED: Final = "map.unarchived"
CANVAS_SAVED: Final = "canvas.saved"
OUTLINE_SAVED: Final = "outline.saved"
DIAGRAM_GENERATED: Final = "diagram.generated"
LAYOUT_RESET: Final = "layout.reset"
SUBPROCESS_CREATED: Final = "subprocess.created"
DETAILS_UPDATED: Final = "details.updated"
PROBLEM_ADDED: Final = "problem.added"
PROBLEM_UPDATED: Final = "problem.updated"
PROBLEM_REMOVED: Final = "problem.removed"
ATTACHMENT_ADDED: Final = "attachment.added"
ATTACHMENT_REMOVED: Final = "attachment.removed"
COMMENT_ADDED: Final = "comment.added"
SNAPSHOT_CREATED: Final = "snapshot.created"
SNAPSHOT_RESTORED: Final = "snapshot.restored"
SNAPSHOT_PUBLISHED: Final = "snapshot.published"
SNAPSHOT_UNPUBLISHED: Final = "snapshot.unpublished"
SNAPSHOT_DELETED: Final = "snapshot.deleted"


class RevisionEvent(Base, UUIDMixin, TimestampMixin):
    """One attributed change to one blueprint.

    The actor's name is denormalised as well as referenced: an audit trail
    that lost its "who" when an account was removed would stop being an audit
    trail exactly when one is wanted.
    """

    __tablename__ = "revision_events"

    map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    actor_label: Mapped[str] = mapped_column(String(255), nullable=False)
    change_type: Mapped[str] = mapped_column(String(50), nullable=False)
    #: The element the change was about, when the API call named one.
    target_kind: Mapped[str | None] = mapped_column(String(20), nullable=True)
    target_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    target_label: Mapped[str | None] = mapped_column(String(255), nullable=True)
    #: The human sentence — "Renamed to 'Order to Cash'".
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)
