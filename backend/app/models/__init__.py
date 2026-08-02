"""SQLAlchemy models.

Importing this package registers every model on ``Base.metadata``. Alembic and
the test suite import it rather than listing modules by hand, so adding a model
here is the only step needed for it to be picked up by autogenerate.
"""

from app.models.base import TimestampMixin, UUIDMixin
from app.models.edge import Edge
from app.models.improvement import ImprovementArea
from app.models.membership import OrganizationMember, TeamMember
from app.models.node import Node
from app.models.oauth import OAuthAccount
from app.models.organization import Organization
from app.models.process_map import ProcessMap
from app.models.swimlane import Swimlane
from app.models.team import Team
from app.models.user import User

__all__ = [
    "Edge",
    "ImprovementArea",
    "Node",
    "OAuthAccount",
    "Organization",
    "OrganizationMember",
    "ProcessMap",
    "Swimlane",
    "Team",
    "TeamMember",
    "TimestampMixin",
    "User",
    "UUIDMixin",
]
