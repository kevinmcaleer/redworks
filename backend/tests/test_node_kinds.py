"""The node vocabulary, and the translation migration 005 applies.

These tests are the reason the mapping lives in one place: the migration, the
API schema and the renderers all read it, and a disagreement between any two of
them would be a silently wrong shape rather than an error.
"""
import pytest

from app.models import node_kinds


@pytest.mark.parametrize(
    "legacy,expected",
    [
        ("task", ("activity", "normal")),
        ("system", ("activity", "service")),
        ("subprocess", ("activity", "subprocess")),
        ("decision", ("gateway", "exclusive")),
        ("gateway", ("gateway", "exclusive")),
        ("start", ("event", "start_normal")),
        ("end", ("event", "end_normal")),
    ],
)
def test_every_legacy_type_translates(legacy, expected):
    assert node_kinds.from_legacy_type(legacy) == expected


def test_an_unrecognised_type_becomes_a_plain_activity():
    """`type` was never constrained, so a stored oddity is possible.

    Rendering it as a box beats refusing to open the map it is on.
    """
    assert node_kinds.from_legacy_type("wibble") == ("activity", "normal")


@pytest.mark.parametrize("legacy", ["task", "system", "subprocess", "start", "end"])
def test_translation_round_trips(legacy):
    kind, subtype = node_kinds.from_legacy_type(legacy)

    assert node_kinds.to_legacy_type(kind, subtype) == legacy


def test_the_gateway_alias_normalises_to_decision():
    """Both named the same thing; `decision` is the one the app writes."""
    kind, subtype = node_kinds.from_legacy_type("gateway")

    assert node_kinds.to_legacy_type(kind, subtype) == "decision"


def test_a_pair_with_no_pre_005_equivalent_falls_back():
    assert node_kinds.to_legacy_type("event", "timer") == "task"


@pytest.mark.parametrize(
    "kind,subtype,valid",
    [
        ("activity", "normal", True),
        ("activity", "service", True),
        ("gateway", "exclusive", True),
        ("event", "start_normal", True),
        # Subtypes do not cross kinds: a gateway is not "normal".
        ("gateway", "normal", False),
        ("activity", "exclusive", False),
        ("wibble", "normal", False),
        ("activity", "wibble", False),
    ],
)
def test_pair_validity(kind, subtype, valid):
    assert node_kinds.is_valid(kind, subtype) is valid


def test_every_kind_has_a_default_subtype():
    """A caller that knows only the kind still has something valid to write."""
    for kind in node_kinds.KINDS:
        assert node_kinds.is_valid(kind, node_kinds.DEFAULT_SUBTYPE[kind])


def test_every_legacy_target_is_a_valid_pair():
    """Guards the mapping against a typo that migration 005 would then store."""
    for kind, subtype in node_kinds.LEGACY_TYPES.values():
        assert node_kinds.is_valid(kind, subtype)


def test_only_activities_reach_the_discovery_map():
    assert node_kinds.is_activity(node_kinds.ACTIVITY)
    assert not node_kinds.is_activity(node_kinds.GATEWAY)
    assert not node_kinds.is_activity(node_kinds.EVENT)
