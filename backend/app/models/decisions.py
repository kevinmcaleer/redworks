"""Decision artifacts: tables, rules, and the links from Decision tasks.

A decision artifact is a ``ProcessMap`` with ``artifact_type='decision'`` —
deliberately, because that one discriminator buys the whole platform:
spaces and their privileges, snapshots and publishing, comments, search, the
revision trail, exports. The diagram's elements are ordinary nodes of kind
``decision`` joined by dependency edges.

What is genuinely new is the logic: a decision table per (sub-)decision —
consideration columns mapped to the data inputs, one conclusion column, rules
top-down — and the exception rows that act as the documented else clause when
no main rule matches.
"""
import uuid

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import TimestampMixin, UUIDMixin


class DecisionTable(Base, UUIDMixin, TimestampMixin):
    """One (sub-)decision's table: its columns, and what it concludes."""

    __tablename__ = "decision_tables"

    map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    #: The decision node this table decides. One table per node.
    node_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("nodes.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    #: What the conclusion column is called — the decision's output.
    output_name: Mapped[str] = mapped_column(
        String(255), nullable=False, default="Conclusion"
    )
    #: ``[{"id": str, "label": str, "input_node_id": str | null}]`` —
    #: consideration columns, optionally mapped to the data inputs feeding
    #: this decision (the create-from-inputs flow fills them in).
    columns: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)


class DecisionRule(Base, UUIDMixin, TimestampMixin):
    """One row of a decision table.

    ``considerations`` maps column id to the condition text. Evaluation is
    top-down first-match over the main rows; the exception rows are the else
    clause — consulted only when no main row matched.
    """

    __tablename__ = "decision_rules"

    table_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("decision_tables.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    considerations: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    conclusion: Mapped[str] = mapped_column(Text, nullable=False, default="")
    is_exception: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    order_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class TaskDecisionLink(Base, UUIDMixin, TimestampMixin):
    """A Decision task in a process, linked to the decision artifact it makes."""

    __tablename__ = "task_decision_links"
    __table_args__ = (
        UniqueConstraint("node_id", "decision_map_id", name="uq_task_decision"),
    )

    #: The Decision task (an activity of subtype "decision") in a process map.
    node_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("nodes.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    decision_map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
