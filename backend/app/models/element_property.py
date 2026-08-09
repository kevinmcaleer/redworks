import uuid
from datetime import date

from sqlalchemy import (
    Boolean,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import TimestampMixin, UUIDMixin


class PropertyDefinition(Base, UUIDMixin, TimestampMixin):
    """One question the Details tab asks of an element.

    Seeded from ``app.models.properties`` rather than created by hand, so the
    migration, the API and the tests cannot disagree about what a property
    means. A table rather than an enum because an organisation can add its own
    (Roadmap 11), and a definition that only existed in code could not be.

    Keys are unique per owner — one global "participants", one "priority" per
    organisation — as two partial indexes, because a plain unique on
    ``(organization_id, key)`` treats NULLs as distinct and would let the
    predefined set carry duplicates.
    """

    __tablename__ = "property_definitions"
    __table_args__ = (
        Index(
            "uq_property_definitions_global_key",
            "key",
            unique=True,
            postgresql_where=text("organization_id IS NULL"),
        ),
        Index(
            "uq_property_definitions_org_key",
            "organization_id",
            "key",
            unique=True,
            postgresql_where=text("organization_id IS NOT NULL"),
        ),
    )

    key: Mapped[str] = mapped_column(String(50), nullable=False)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    value_type: Mapped[str] = mapped_column(String(20), nullable=False)
    #: Which section of the Details tab it appears under.
    group_name: Mapped[str] = mapped_column(String(50), nullable=False)
    help_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    order_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    #: Null for the predefined set, which every organisation gets. Filled in
    #: for ones an organisation defines for itself.
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    #: A swatch the dialogs and the Documentation view use to mark the
    #: property's values. Only custom properties carry one.
    color: Mapped[str | None] = mapped_column(String(20), nullable=True)
    #: Restricted to the glossary-defined set for its category. Writing a value
    #: outside it is refused rather than captured — the whole point of an
    #: enumerated property is that its vocabulary is decided, not discovered.
    enumerated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class HiddenProperty(Base, UUIDMixin, TimestampMixin):
    """One organisation's decision not to ask one predefined question.

    A row here rather than a flag on the definition, because the predefined set
    is shared: a ``hidden`` column on the global "Suppliers" row would hide it
    for every organisation at once. The values an element already gave survive
    hiding — unhide and they are still there.
    """

    __tablename__ = "hidden_properties"
    __table_args__ = (
        UniqueConstraint(
            "organization_id", "definition_id", name="uq_hidden_property"
        ),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    definition_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("property_definitions.id", ondelete="CASCADE"),
        nullable=False,
    )


class ElementPropertyValue(Base, UUIDMixin, TimestampMixin):
    """What one element answered to one question.

    The target is polymorphic — ``target_kind`` plus ``target_id`` rather than
    three nullable foreign keys — because a milestone documents exactly as an
    activity does and a process does too. Three columns would mean three code
    paths for one idea, and a fourth carrier later would mean a fourth column.

    The cost is that the database cannot enforce the reference. That is paid
    for deliberately: deleting a map already cascades through the service
    layer, and ``app.services.attachments.sweep`` clears anything left behind.

    Typed columns rather than one text column: a due date that sorts and a
    cycle time that adds up are what make the later chunks — analysis, exports,
    the glossary — possible without parsing text back into meaning. Exactly one
    is filled, chosen by the definition's ``value_type``.
    """

    __tablename__ = "element_property_values"
    __table_args__ = (
        # One answer per question per element — except for list properties,
        # where each entry is its own row and ``position`` keeps their order.
        UniqueConstraint(
            "target_kind",
            "target_id",
            "definition_id",
            "position",
            name="uq_property_value_target",
        ),
        Index("ix_property_values_target", "target_kind", "target_id"),
    )

    target_kind: Mapped[str] = mapped_column(String(20), nullable=False)
    target_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    definition_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("property_definitions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    #: Which entry this is, for a list property. Zero for everything else.
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    value_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    value_number: Mapped[float | None] = mapped_column(Float, nullable=True)
    value_date: Mapped[date | None] = mapped_column(nullable=True)
    #: The glossary term this answer is, when it is one — text answers only.
    #: SET NULL rather than CASCADE because deleting a glossary entry retracts
    #: the term, not the fact that an element gave that answer.
    glossary_value_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("glossary_values.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
