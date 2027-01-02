"""The documents a process creates, approves and files away.

A document is a term on the organisation's own list, like a system or a role,
so "Project brief" is one thing however many processes touch it. What a step
does to it is a row here, which is enough to work out who creates it, where it
is approved and whether anything ever files it.
"""
from typing import Final
import uuid

from sqlalchemy import (
    Boolean,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import TimestampMixin, UUIDMixin

#: The list documents are kept in, among the other ``glossary_values``.
CATEGORY: Final = "key_documents"

# ------------------------------------------------- what a step does to one

CREATE: Final = "create"
UPDATE: Final = "update"
REVIEW: Final = "review"
APPROVE: Final = "approve"
USE: Final = "use"
ARCHIVE: Final = "archive"
DESTROY: Final = "destroy"
ACTIONS: Final = (CREATE, UPDATE, REVIEW, APPROVE, USE, ARCHIVE, DESTROY)

# --------------------------------------------- what should happen at the end

UNDECIDED: Final = "undecided"
ARCHIVE_THEN_DESTROY: Final = "archive_then_destroy"
ARCHIVE_AND_KEEP: Final = "archive_and_keep"
DESTROY_ONLY: Final = "destroy"
ENDINGS: Final = (UNDECIDED, ARCHIVE_THEN_DESTROY, ARCHIVE_AND_KEEP, DESTROY_ONLY)

# ------------------------------------------------ parts given to a role by hand

ACCOUNTABLE: Final = "accountable"
CONSULTED: Final = "consulted"
INFORMED: Final = "informed"
PARTS: Final = (ACCOUNTABLE, CONSULTED, INFORMED)


def _document_id(**more) -> Mapped[uuid.UUID]:
    return mapped_column(
        UUID(as_uuid=True),
        ForeignKey("glossary_values.id", ondelete="CASCADE"),
        nullable=False,
        **more,
    )


class NodeDocument(Base, UUIDMixin, TimestampMixin):
    """One thing one step does to one document."""

    __tablename__ = "node_documents"
    __table_args__ = (
        UniqueConstraint(
            "node_id", "document_id", "action", name="uq_node_document_action"
        ),
    )

    node_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("nodes.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    document_id: Mapped[uuid.UUID] = _document_id(index=True)
    action: Mapped[str] = mapped_column(String(20), nullable=False)
    #: The state the step leaves it in, when the action does not say enough:
    #: "Draft", "Signed off". Optional.
    status: Mapped[str | None] = mapped_column(String(100), nullable=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class DocumentSettings(Base, TimestampMixin):
    """What is true of a document wherever it is used. No row means defaults."""

    __tablename__ = "document_settings"

    document_id: Mapped[uuid.UUID] = _document_id(primary_key=True)
    needs_approval: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    ending: Mapped[str] = mapped_column(
        String(30), nullable=False, default=UNDECIDED,
        server_default=text(f"'{UNDECIDED}'"),
    )
    #: How long it is kept, in the organisation's own words: "7 years".
    keep_for: Mapped[str | None] = mapped_column(String(100), nullable=True)
    template_url: Mapped[str | None] = mapped_column(String(2000), nullable=True)


class DocumentRole(Base, UUIDMixin, TimestampMixin):
    """A role's part in a document that no step says.

    Who creates, reviews and uses it comes from the steps. This is for the rest
    of the RACI: whoever answers for it, and people told about it who do no
    step of their own.
    """

    __tablename__ = "document_roles"
    __table_args__ = (
        UniqueConstraint("document_id", "role_id", name="uq_document_role"),
        # One person answers for a document, or nobody really does.
        Index(
            "uq_document_accountable",
            "document_id",
            unique=True,
            postgresql_where=text(f"part = '{ACCOUNTABLE}'"),
        ),
    )

    document_id: Mapped[uuid.UUID] = _document_id()
    role_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("glossary_values.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    part: Mapped[str] = mapped_column(String(20), nullable=False)
