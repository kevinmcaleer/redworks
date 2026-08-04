import uuid

from sqlalchemy import BigInteger, ForeignKey, Index, String, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import TimestampMixin, UUIDMixin

#: An uploaded file, stored on disk under the configured attachments path.
FILE = "file"
#: A named hyperlink. Most process documentation lives in something else
#: already — a policy in SharePoint, a form in a ticketing system — and copying
#: it in would create a second copy to go stale.
LINK = "link"
KINDS = (FILE, LINK)


class Attachment(Base, UUIDMixin, TimestampMixin):
    """A file or a link, hung off an activity, a milestone or a process.

    The same polymorphic target as ``ElementPropertyValue``, for the same
    reason: a milestone can carry its own evidence, and so can the process as a
    whole.

    ``organization_id`` is stored rather than derived through the target so
    quota can be counted with one query. It is also what makes the quota
    enforceable at all: the target may be a node on a map in a team, and
    walking back up that chain on every upload to answer "whose disk is this"
    would be several joins per file.
    """

    __tablename__ = "attachments"
    __table_args__ = (Index("ix_attachments_target", "target_kind", "target_id"),)

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    target_kind: Mapped[str] = mapped_column(String(20), nullable=False)
    target_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)

    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    #: What to call it in the list. For a link this is the link text; for a
    #: file it starts as the uploaded filename and can be renamed.
    name: Mapped[str] = mapped_column(String(255), nullable=False)

    #: Links only.
    url: Mapped[str | None] = mapped_column(Text, nullable=True)

    #: Files only. ``stored_name`` is what is on disk — a uuid, never the
    #: uploaded name, because an uploaded name can be anything at all and a
    #: filename is not a place to be trusting.
    stored_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    content_type: Mapped[str | None] = mapped_column(String(100), nullable=True)
    size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)

    #: Set when the file arrived by being pasted into the documentation editor.
    #: It is an attachment either way — the issue asks for embedded images to
    #: be double-recorded — but the Attachments tab says where it came from.
    embedded: Mapped[bool] = mapped_column(nullable=False, default=False)

    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
