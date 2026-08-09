"""Comments, follows and notifications: the social layer.

Conversations happen *on the process* — a comment belongs to an element, a
thread is a root comment and its replies, and unread state is a per-user
watermark per element rather than a row per comment read (the question a
balloon answers is "anything new here since I last looked?", and a watermark
answers it in one comparison).

Author names are denormalised as well as referenced, for the same reason the
revision trail's are: a conversation that lost its "who" when an account was
removed would stop being a record of anything.
"""
import uuid
from typing import Final

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import TimestampMixin, UUIDMixin

#: What a notification is about.
REPLY: Final = "reply"
COMMENT: Final = "comment"
FOLLOWED_CHANGE: Final = "followed_change"


class Comment(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "comments"

    map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    target_kind: Mapped[str] = mapped_column(String(20), nullable=False)
    target_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, index=True
    )
    #: Null for a thread root. CASCADE: deleting a root (admin override) takes
    #: the whole thread — half a conversation is worse than none.
    parent_comment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("comments.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    author_label: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    #: Edits are allowed and flagged, so a reply cannot be made to look like it
    #: answered something that was never said.
    edited: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class CommentRead(Base, UUIDMixin, TimestampMixin):
    """When one user last looked at one element's conversation."""

    __tablename__ = "comment_reads"
    __table_args__ = (
        UniqueConstraint(
            "user_id", "target_kind", "target_id", name="uq_comment_read"
        ),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    target_kind: Mapped[str] = mapped_column(String(20), nullable=False)
    target_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    last_read_at: Mapped[object] = mapped_column(DateTime(timezone=True), nullable=False)


class Follow(Base, UUIDMixin, TimestampMixin):
    """One user following one artifact — a whole process, or one activity."""

    __tablename__ = "follows"
    __table_args__ = (
        UniqueConstraint("user_id", "target_kind", "target_id", name="uq_follow"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    #: "map" or "node".
    target_kind: Mapped[str] = mapped_column(String(20), nullable=False)
    target_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, index=True
    )
    #: The blueprint the target belongs to — stored so the stream's Followed
    #: filter and change fan-out resolve without walking the polymorphic ref.
    map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )


class Notification(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "notifications"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    #: reply | comment | followed_change
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    map_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=True,
    )
    target_kind: Mapped[str | None] = mapped_column(String(20), nullable=True)
    target_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    actor_label: Mapped[str] = mapped_column(String(255), nullable=False)
    detail: Mapped[str] = mapped_column(Text, nullable=False)
    read: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
