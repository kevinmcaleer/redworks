"""SQLAlchemy models.

Importing this package registers every model on ``Base.metadata``. Alembic and
the test suite import it rather than listing modules by hand, so adding a model
here is the only step needed for it to be picked up by autogenerate.
"""

from app.models.attachment import Attachment
from app.models.auth_attempt import AuthAttempt
from app.models.base import TimestampMixin, UUIDMixin
from app.models import analysis
from app.models.analysis import ColorLegend, Playback
from app.models import collaboration
from app.models.collaboration import Comment, CommentRead, Follow, Notification
from app.models.decisions import DecisionRule, DecisionTable, TaskDecisionLink
from app.models import document
from app.models.document import DocumentRole, DocumentSettings, NodeDocument
from app.models.edge import Edge
from app.models.element_property import (
    ElementPropertyValue,
    HiddenProperty,
    PropertyDefinition,
)
from app.models.email_token import EmailToken
from app.models import glossary
from app.models.glossary import GlossaryValue
from app.models.improvement import ImprovementArea
from app.models.invitation import Invitation
from app.models.membership import OrganizationMember, TeamMember
from app.models.milestone import Milestone
from app.models.node import Node
from app.models import node_kinds
from app.models import properties
from app.models import roles
from app.models.oauth import OAuthAccount
from app.models.organization import Organization
from app.models.process_link import ProcessLink
from app.models.process_map import ProcessMap
from app.models.session import Session
from app.models import space as space_kinds
from app.models.space import ArtifactTag, Space, SpaceMember, Tag
from app.models import snapshot as revision_kinds
from app.models.snapshot import RevisionEvent, Snapshot
from app.models.swimlane import Swimlane
from app.models.team import Team
from app.models.user import User

__all__ = [
    "ProcessLink",
    "analysis",
    "ArtifactTag",
    "Attachment",
    "AuthAttempt",
    "collaboration",
    "ColorLegend",
    "Comment",
    "CommentRead",
    "DecisionRule",
    "DecisionTable",
    "document",
    "DocumentRole",
    "DocumentSettings",
    "Edge",
    "TaskDecisionLink",
    "Follow",
    "Notification",
    "Playback",
    "Space",
    "SpaceMember",
    "space_kinds",
    "Tag",
    "ElementPropertyValue",
    "EmailToken",
    "glossary",
    "GlossaryValue",
    "HiddenProperty",
    "ImprovementArea",
    "Invitation",
    "Milestone",
    "Node",
    "node_kinds",
    "NodeDocument",
    "properties",
    "PropertyDefinition",
    "OAuthAccount",
    "Organization",
    "OrganizationMember",
    "ProcessMap",
    "revision_kinds",
    "RevisionEvent",
    "roles",
    "Session",
    "Snapshot",
    "Swimlane",
    "Team",
    "TeamMember",
    "TimestampMixin",
    "User",
    "UUIDMixin",
]
