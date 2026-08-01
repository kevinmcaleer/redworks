"""Mapper configuration tests.

SQLAlchemy resolves relationships lazily, so a broken relationship stays
invisible until the first ORM query. These tests force resolution at import
time instead.
"""
import pytest
from sqlalchemy import inspect
from sqlalchemy.orm import configure_mappers

# Imported per module because app/models/__init__.py is empty — see issue #13.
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

ALL_MODELS = [
    Edge,
    ImprovementArea,
    Node,
    OAuthAccount,
    Organization,
    OrganizationMember,
    ProcessMap,
    Swimlane,
    Team,
    TeamMember,
    User,
]


def test_all_mappers_configure():
    """Every relationship resolves — guards against AmbiguousForeignKeysError."""
    configure_mappers()


@pytest.mark.parametrize("model", ALL_MODELS, ids=lambda m: m.__name__)
def test_model_has_mapped_table(model):
    assert inspect(model).local_table is not None


def test_process_map_nodes_uses_map_id():
    """nodes has two FKs to process_maps, so this relationship must disambiguate."""
    relationship = inspect(ProcessMap).relationships["nodes"]

    assert relationship.mapper.class_ is Node
    assert [column.name for column in relationship.local_remote_pairs[0]] == [
        "id",
        "map_id",
    ]


def test_node_linked_map_is_separate_from_parent_map():
    """A subprocess link must not be confused with map ownership."""
    linked_map = inspect(Node).relationships["linked_map"]

    assert [column.name for column in linked_map.local_remote_pairs[0]] == [
        "linked_map_id",
        "id",
    ]


def test_edge_endpoints_resolve_to_distinct_columns():
    edge = inspect(Edge).relationships

    assert edge["source_node"].local_remote_pairs[0][0].name == "source_node_id"
    assert edge["target_node"].local_remote_pairs[0][0].name == "target_node_id"


def test_process_map_self_reference():
    """Maps nest via parent_map_id for drill-down navigation."""
    parent = inspect(ProcessMap).relationships["parent_map"]

    assert parent.mapper.class_ is ProcessMap
