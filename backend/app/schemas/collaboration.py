"""Comments, follows, notifications and the stream, over the wire."""
import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class CommentCreate(BaseModel):
    body: str = Field(min_length=1, max_length=5000)
    parent_comment_id: uuid.UUID | None = None


class CommentEdit(BaseModel):
    body: str = Field(min_length=1, max_length=5000)


class CommentRead(BaseModel):
    id: uuid.UUID
    author_id: uuid.UUID | None = None
    author_label: str
    body: str
    edited: bool = False
    created_at: datetime
    replies: list["CommentRead"] = Field(default_factory=list)


class CommentsPage(BaseModel):
    threads: list[CommentRead] = Field(default_factory=list)
    #: Comments here the caller has not seen — the balloon's number.
    unread: int = 0


class FollowWrite(BaseModel):
    #: map | node
    target_kind: str
    target_id: uuid.UUID
    map_id: uuid.UUID


class FollowRead(BaseModel):
    target_kind: str
    target_id: uuid.UUID
    map_id: uuid.UUID
    #: The followed thing, named readably.
    label: str = ""


class NotificationRead(BaseModel):
    id: uuid.UUID
    kind: str
    map_id: uuid.UUID | None = None
    target_kind: str | None = None
    target_id: uuid.UUID | None = None
    actor_label: str
    detail: str
    read: bool = False
    created_at: datetime


class NotificationsPage(BaseModel):
    notifications: list[NotificationRead] = Field(default_factory=list)
    unread: int = 0


class NotificationsMarkRead(BaseModel):
    #: Absent means everything.
    ids: list[uuid.UUID] | None = None


class StreamEntry(BaseModel):
    id: str
    map_id: str
    map_name: str
    actor_label: str
    change_type: str
    target_kind: str | None = None
    target_id: str | None = None
    target_label: str | None = None
    detail: str | None = None
    created_at: str


class StreamPage(BaseModel):
    entries: list[StreamEntry] = Field(default_factory=list)
