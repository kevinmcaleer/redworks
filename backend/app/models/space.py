"""Spaces: the access-controlled shelves blueprints live on.

A space is a folder with an opinion about who may look inside. They nest, and
a child inherits its parent's participants by default — a department's private
area stays private all the way down unless a child deliberately opens up or
locks down further (``inherit_permissions`` off, own rows only).

Privileges are named for what they let a participant *do*, following
Blueworks: Blueprint Processes (create and edit blueprints here), Compose
Decisions (reserved until Roadmap 19 activates it), Edit Space (create child
spaces), Manage Space (participants and the space operations). Having any row
at all is what grants sight of the space; organisation admins see everything.

Effective ability is the intersection of organisation role and space
privilege: a space row cannot make a viewer an editor, and an editor without
a row cannot see the space at all.
"""
import uuid
from typing import Final

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import TimestampMixin, UUIDMixin

#: The synthetic groups every organisation has without creating them.
ALL_EDITORS: Final = "all_editors"
ALL_ADMINS: Final = "all_admins"
BUILTIN_GROUPS: Final = (ALL_EDITORS, ALL_ADMINS)


class Space(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "spaces"

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    parent_space_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("spaces.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    #: Whether the parent's participants apply here too. Off means this space
    #: decides its own access from its own rows alone.
    inherit_permissions: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    archived: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    #: Where it comes among its siblings. Null until somebody puts them in
    #: order, and then they are read by name.
    position: Mapped[int | None] = mapped_column(Integer, nullable=True)


class SpaceMember(Base, UUIDMixin, TimestampMixin):
    """One participant's standing in one space.

    Exactly one of ``user_id``, ``team_id``, ``builtin_group`` names who —
    a person, a group, or one of the synthetic everyone-of-a-kind groups.
    """

    __tablename__ = "space_members"
    __table_args__ = (
        UniqueConstraint("space_id", "user_id", name="uq_space_member_user"),
        UniqueConstraint("space_id", "team_id", name="uq_space_member_team"),
        UniqueConstraint(
            "space_id", "builtin_group", name="uq_space_member_builtin"
        ),
        CheckConstraint(
            "num_nonnulls(user_id, team_id, builtin_group) = 1",
            name="ck_space_member_one_subject",
        ),
    )

    space_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("spaces.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    team_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("teams.id", ondelete="CASCADE"), nullable=True
    )
    builtin_group: Mapped[str | None] = mapped_column(String(20), nullable=True)

    #: Create and edit blueprints in this space.
    blueprint_processes: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    #: Reserved: activates with Roadmap 19's decision artifacts.
    compose_decisions: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    #: Create child spaces.
    edit_space: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    #: Participants, and the space operations (rename, move, archive, delete).
    manage_space: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class Tag(Base, UUIDMixin, TimestampMixin):
    """One label the organisation files things under. Case kept, match folded."""

    __tablename__ = "tags"
    __table_args__ = (
        UniqueConstraint("organization_id", "name", name="uq_tag_org_name"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(50), nullable=False)


class ArtifactTag(Base, UUIDMixin, TimestampMixin):
    """A tag applied to one artifact — a blueprint or a space."""

    __tablename__ = "artifact_tags"
    __table_args__ = (
        UniqueConstraint(
            "tag_id", "target_kind", "target_id", name="uq_artifact_tag"
        ),
    )

    tag_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tags.id", ondelete="CASCADE"), nullable=False
    )
    #: "map" or "space".
    target_kind: Mapped[str] = mapped_column(String(20), nullable=False)
    target_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, index=True
    )
