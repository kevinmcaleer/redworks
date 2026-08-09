"""Colour legends and playbacks: the analysis and storytelling layer.

A colour on a diagram is a claim — "these five steps are the expensive ones" —
and a legend is what stops it being a private code. Legends exist at two
scopes: an organisation defines house legends centrally, and a blueprint
carries the one that explains *its* colours.

A playback is an authored walk through the process: an ordered path of
elements a stakeholder is stepped through, with the story told in its name
and description. Ten per blueprint, which is Blueworks' own ceiling — enough
for the happy path, the exceptions and the pitch, not enough to become a
second process model.
"""
import uuid
from typing import Final

from sqlalchemy import ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import TimestampMixin, UUIDMixin

#: Blueworks' own ceiling, kept deliberately.
MAX_PLAYBACKS: Final = 10


class ColorLegend(Base, UUIDMixin, TimestampMixin):
    """What the colours mean.

    ``map_id`` null is an organisation-level template, administered centrally
    and offered when a blueprint builds its own; set, it is that blueprint's
    legend. Entries are ``[{"color": "#rrggbb", "label": "Costly"}]`` — JSONB
    rather than a child table because a legend is read whole, edited whole,
    and never queried by entry.
    """

    __tablename__ = "color_legends"

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    map_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=True,
        unique=True,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    entries: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)


class Playback(Base, UUIDMixin, TimestampMixin):
    """One authored walk through a blueprint.

    ``path`` holds ``{"steps": ["<node id>", …]}`` — the ordered elements the
    run steps through. Ids rather than a parallel structure because the path
    *is* a selection of the diagram: everything else about a step (label,
    details, children) is read live from the elements themselves.
    """

    __tablename__ = "playbacks"

    map_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("process_maps.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    path: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    order_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
