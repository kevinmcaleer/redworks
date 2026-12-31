"""The business glossary: every term the organisation documents with.

Blueworks' glossary is not a separate dictionary someone curates on a good day;
it is a side effect of documenting. Type "Finance Dept" as a participant and it
becomes a glossary item in the Participants category; type it again anywhere
and the type-ahead offers it back. That loop — capture on write, offer on the
next write — is what stops "Finance Dept" and "finance" becoming two
participants that every later analysis has to know are one.

Categories are property keys rather than a hierarchy of their own: the glossary
answers "what has been said in this field", and the field is the category.

Visibility is a status, not a boolean, because the three states mean different
things to the person typing:

* ``when_used`` — the default for captured terms. It exists because someone
  used it, and it disappears from suggestions if nothing uses it any more.
* ``always`` — an admin says this term is part of the vocabulary even before
  anyone has used it. This is how an enumerated property's allowed set is
  built ahead of use.
* ``preferred`` — ``always``, plus it sorts first. The nudge toward the term
  the organisation wants, without forbidding the others.
"""
from typing import Final
import uuid

from sqlalchemy import ForeignKey, Index, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import TimestampMixin, UUIDMixin

WHEN_USED: Final = "when_used"
ALWAYS: Final = "always"
PREFERRED: Final = "preferred"
VISIBILITY_STATUSES: Final = (WHEN_USED, ALWAYS, PREFERRED)

#: Where a system is in its life. A retired one stays on the maps that use it
#: and is no longer offered for new steps.
IN_USE: Final = "in_use"
PLANNED: Final = "planned"
BEING_REPLACED: Final = "being_replaced"
RETIRED: Final = "retired"
LIFECYCLES: Final = (IN_USE, PLANNED, BEING_REPLACED, RETIRED)


class GlossaryValue(Base, UUIDMixin, TimestampMixin):
    """One term, in one category, for one organisation.

    Uniqueness is case-insensitive — retyping "finance" when "Finance" exists
    must find the existing term, because becoming one entry is the entire
    point. The first-seen casing is what is kept and offered back.
    """

    __tablename__ = "glossary_values"
    __table_args__ = (
        Index(
            "uq_glossary_org_category_value",
            "organization_id",
            "category",
            text("lower(value)"),
            unique=True,
        ),
        Index("ix_glossary_org_category", "organization_id", "category"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    #: The property key this term was said in ("participants", "systems", or a
    #: custom property's key). A string rather than a foreign key so deleting a
    #: custom property leaves its vocabulary readable rather than orphaned.
    category: Mapped[str] = mapped_column(String(50), nullable=False)
    value: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    visibility_status: Mapped[str] = mapped_column(
        String(20), nullable=False, default=WHEN_USED
    )
    #: Other names people use for the same thing ("APO" for "SAP APO"). Typing
    #: one finds this term instead of creating a second.
    aliases: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    lifecycle: Mapped[str] = mapped_column(
        String(20), nullable=False, default=IN_USE, server_default=text(f"'{IN_USE}'")
    )
