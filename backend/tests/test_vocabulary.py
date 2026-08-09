"""The rules that go with the curated element set.

Pure tests for the rules themselves, then HTTP tests that they hold whichever
way an element arrives — through the bulk canvas save or a single endpoint.
"""
import uuid

import pytest

from app.models import node_kinds
from app.services import vocabulary
from app.services.vocabulary import Element, VocabularyError
from tests.conftest import requires_db


def event(subtype: str, key: str = "e", **extra) -> Element:
    return Element(key=key, kind=node_kinds.EVENT, subtype=subtype, **extra)


def activity(key: str = "a", subtype: str = node_kinds.NORMAL) -> Element:
    return Element(key=key, kind=node_kinds.ACTIVITY, subtype=subtype)


# ------------------------------------------------------------ start events


def test_one_normal_start_is_fine():
    vocabulary.check([event(node_kinds.START_NORMAL)])


def test_two_normal_starts_are_refused():
    """Nobody can say where a process with two unconditional starts begins."""
    with pytest.raises(VocabularyError, match="one normal start"):
        vocabulary.check(
            [event(node_kinds.START_NORMAL, "a"), event(node_kinds.START_NORMAL, "b")]
        )


def test_several_message_starts_are_allowed():
    """A process can genuinely begin because any of several messages arrived."""
    vocabulary.check(
        [event(node_kinds.START_MESSAGE, "a"), event(node_kinds.START_MESSAGE, "b")]
    )


def test_a_message_start_alongside_a_normal_one_is_allowed():
    vocabulary.check(
        [event(node_kinds.START_NORMAL, "a"), event(node_kinds.START_TIMER, "b")]
    )


# --------------------------------------------------------- boundary events


def test_a_boundary_event_attaches_to_an_activity():
    vocabulary.check(
        [activity("work"), event(node_kinds.BOUNDARY_TIMER, "b", attached_to="work")]
    )


def test_a_boundary_event_needs_something_to_attach_to():
    with pytest.raises(VocabularyError, match="has to be attached"):
        vocabulary.check([event(node_kinds.BOUNDARY_TIMER, "b")])


def test_a_boundary_event_cannot_hang_off_a_gateway():
    """"While this is happening" only means something for work."""
    router = Element(key="g", kind=node_kinds.GATEWAY, subtype=node_kinds.EXCLUSIVE)

    with pytest.raises(VocabularyError, match="only be attached to an activity"):
        vocabulary.check(
            [router, event(node_kinds.BOUNDARY_ERROR, "b", attached_to="g")]
        )


def test_a_boundary_event_cannot_attach_to_something_off_the_map():
    with pytest.raises(VocabularyError, match="not on this map"):
        vocabulary.check([event(node_kinds.BOUNDARY_TIMER, "b", attached_to="ghost")])


def test_three_boundary_events_are_allowed():
    vocabulary.check(
        [
            activity("work"),
            event(node_kinds.BOUNDARY_TIMER, "b1", attached_to="work"),
            event(node_kinds.BOUNDARY_MESSAGE, "b2", attached_to="work"),
            event(node_kinds.BOUNDARY_ERROR, "b3", attached_to="work"),
        ]
    )


def test_a_fourth_boundary_event_is_refused():
    """An activity ringed with exceptions has stopped communicating."""
    with pytest.raises(VocabularyError, match="at most 3"):
        vocabulary.check(
            [activity("work")]
            + [
                event(node_kinds.BOUNDARY_TIMER, f"b{i}", attached_to="work")
                for i in range(4)
            ]
        )


def test_the_limit_is_per_activity_not_per_map():
    vocabulary.check(
        [activity("one"), activity("two")]
        + [
            event(node_kinds.BOUNDARY_TIMER, f"a{i}", attached_to="one")
            for i in range(3)
        ]
        + [
            event(node_kinds.BOUNDARY_TIMER, f"b{i}", attached_to="two")
            for i in range(3)
        ]
    )


def test_an_error_boundary_event_cannot_be_non_interrupting():
    """An error is the work having failed. There is no carrying on regardless."""
    with pytest.raises(VocabularyError, match="always interrupts"):
        vocabulary.check(
            [
                activity("work"),
                event(
                    node_kinds.BOUNDARY_ERROR,
                    "b",
                    attached_to="work",
                    interrupting=False,
                ),
            ]
        )


def test_other_boundary_events_may_be_non_interrupting():
    vocabulary.check(
        [
            activity("work"),
            event(
                node_kinds.BOUNDARY_TIMER, "b", attached_to="work", interrupting=False
            ),
        ]
    )


def test_only_a_boundary_event_may_be_attached():
    with pytest.raises(VocabularyError, match="Only a boundary event"):
        vocabulary.check(
            [activity("work"), Element(key="x", kind="activity", subtype="normal", attached_to="work")]
        )


# ---------------------------------------------------------- the data blob


def test_a_loop_marker_survives_on_an_activity():
    cleaned = vocabulary.normalise(
        node_kinds.ACTIVITY, node_kinds.NORMAL, {"loop": "multi_instance"}
    )

    assert cleaned["loop"] == "multi_instance"


def test_a_loop_marker_is_dropped_from_a_gateway():
    """A value nobody will ever read is one that gets believed eventually."""
    cleaned = vocabulary.normalise(
        node_kinds.GATEWAY, node_kinds.EXCLUSIVE, {"loop": "simple"}
    )

    assert "loop" not in cleaned


def test_an_unrecognised_loop_marker_is_dropped():
    cleaned = vocabulary.normalise(
        node_kinds.ACTIVITY, node_kinds.NORMAL, {"loop": "sideways"}
    )

    assert "loop" not in cleaned


def test_an_external_participant_survives_on_a_message_event():
    cleaned = vocabulary.normalise(
        node_kinds.EVENT, node_kinds.START_MESSAGE, {"external_participant": "Customer"}
    )

    assert cleaned["external_participant"] == "Customer"


def test_an_external_participant_is_dropped_from_a_timer():
    cleaned = vocabulary.normalise(
        node_kinds.EVENT, node_kinds.START_TIMER, {"external_participant": "Customer"}
    )

    assert "external_participant" not in cleaned


def test_an_error_boundary_event_is_forced_interrupting():
    cleaned = vocabulary.normalise(
        node_kinds.EVENT, node_kinds.BOUNDARY_ERROR, {"interrupting": False}
    )

    assert cleaned["interrupting"] is True


def test_the_interrupting_flag_is_dropped_from_a_plain_event():
    cleaned = vocabulary.normalise(
        node_kinds.EVENT, node_kinds.START_NORMAL, {"interrupting": False}
    )

    assert "interrupting" not in cleaned


def test_unrelated_data_is_left_alone():
    cleaned = vocabulary.normalise(
        node_kinds.ACTIVITY, node_kinds.NORMAL, {"cost": 3, "notes": "keep"}
    )

    assert cleaned == {"cost": 3, "notes": "keep"}


@pytest.mark.parametrize(
    "data,expected",
    [({"external_participant": "  Customer  "}, "Customer"), ({"external_participant": "  "}, None), ({}, None)],
)
def test_reading_the_external_participant(data, expected):
    assert vocabulary.external_participant(data) == expected


# -------------------------------------------------------------- over HTTP


pytestmark_db = requires_db


def node_payload(local_id: str, kind: str, subtype: str, **extra) -> dict:
    return {
        "local_id": local_id,
        "kind": kind,
        "subtype": subtype,
        "position_x": 0,
        "position_y": 0,
        **extra,
    }


@requires_db
async def test_the_canvas_save_refuses_a_second_normal_start(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "nodes": [
                node_payload("s1", "event", "start_normal"),
                node_payload("s2", "event", "start_normal"),
            ],
        },
    )

    assert response.status_code == 422
    assert "one normal start" in response.json()["detail"]


@requires_db
async def test_the_canvas_save_refuses_a_fourth_boundary_event(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "nodes": [
                node_payload("work", "activity", "normal"),
                *[
                    node_payload(
                        f"b{i}", "event", "boundary_timer", attached_to_local_id="work"
                    )
                    for i in range(4)
                ],
            ],
        },
    )

    assert response.status_code == 422
    assert "at most 3" in response.json()["detail"]


@requires_db
async def test_the_canvas_save_accepts_three_boundary_events(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "nodes": [
                node_payload("work", "activity", "normal"),
                node_payload("b1", "event", "boundary_timer", attached_to_local_id="work"),
                node_payload("b2", "event", "boundary_message", attached_to_local_id="work"),
                node_payload("b3", "event", "boundary_error", attached_to_local_id="work"),
            ],
        },
    )

    assert response.status_code == 200, response.text
    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    host = next(n for n in canvas["nodes"] if n["kind"] == "activity")
    attached = [n for n in canvas["nodes"] if n["attached_to_node_id"] == host["id"]]
    assert len(attached) == 3


@requires_db
async def test_the_canvas_save_refuses_a_non_interrupting_error(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "nodes": [
                node_payload("work", "activity", "normal"),
                node_payload(
                    "b",
                    "event",
                    "boundary_error",
                    attached_to_local_id="work",
                    data={"interrupting": False},
                ),
            ],
        },
    )

    assert response.status_code == 422
    assert "always interrupts" in response.json()["detail"]


@requires_db
async def test_a_single_endpoint_refuses_a_second_normal_start(client, process_map):
    await client.post(
        f"/api/maps/{process_map.id}/nodes",
        json={"kind": "event", "subtype": "start_normal", "position_x": 0, "position_y": 0},
    )

    response = await client.post(
        f"/api/maps/{process_map.id}/nodes",
        json={"kind": "event", "subtype": "start_normal", "position_x": 1, "position_y": 0},
    )

    assert response.status_code == 422
    assert "one normal start" in response.json()["detail"]


@requires_db
async def test_a_refused_element_leaves_nothing_behind(client, process_map):
    """The rules run before the commit, so a rejection is not a half-write."""
    await client.post(
        f"/api/maps/{process_map.id}/nodes",
        json={"kind": "event", "subtype": "start_normal", "position_x": 0, "position_y": 0},
    )

    await client.post(
        f"/api/maps/{process_map.id}/nodes",
        json={"kind": "event", "subtype": "start_normal", "position_x": 1, "position_y": 0},
    )

    nodes = (await client.get(f"/api/maps/{process_map.id}/nodes")).json()
    assert len(nodes) == 1


@requires_db
async def test_changing_a_type_drops_data_that_no_longer_applies(client, process_map):
    created = (
        await client.post(
            f"/api/maps/{process_map.id}/nodes",
            json={
                "kind": "activity",
                "subtype": "normal",
                "position_x": 0,
                "position_y": 0,
                "data": {"loop": "simple"},
            },
        )
    ).json()
    assert created["data"]["loop"] == "simple"

    changed = await client.put(
        f"/api/maps/{process_map.id}/nodes/{created['id']}",
        json={"kind": "gateway", "subtype": "exclusive"},
    )

    assert changed.status_code == 200
    assert "loop" not in changed.json()["data"]


@requires_db
async def test_every_new_subtype_is_accepted(client, process_map):
    """The chunk is data: each of these has to be storable with no schema change."""
    for kind, subtypes in node_kinds.SUBTYPES.items():
        for subtype in subtypes:
            if node_kinds.is_boundary(kind, subtype) or subtype == node_kinds.START_NORMAL:
                continue
            response = await client.post(
                f"/api/maps/{process_map.id}/nodes",
                json={
                    "kind": kind,
                    "subtype": subtype,
                    "position_x": 0,
                    "position_y": 0,
                },
            )
            assert response.status_code == 201, f"{kind}/{subtype}: {response.text}"


@requires_db
async def test_a_boundary_event_on_a_gateway_is_refused(client, process_map):
    router = (
        await client.post(
            f"/api/maps/{process_map.id}/nodes",
            json={"kind": "gateway", "subtype": "exclusive", "position_x": 0, "position_y": 0},
        )
    ).json()

    response = await client.post(
        f"/api/maps/{process_map.id}/nodes",
        json={
            "kind": "event",
            "subtype": "boundary_error",
            "position_x": 0,
            "position_y": 0,
            "attached_to_node_id": router["id"],
        },
    )

    assert response.status_code == 422
    assert "only be attached to an activity" in response.json()["detail"]


@requires_db
async def test_a_boundary_event_from_another_map_is_refused(client, process_map):
    response = await client.post(
        f"/api/maps/{process_map.id}/nodes",
        json={
            "kind": "event",
            "subtype": "boundary_timer",
            "position_x": 0,
            "position_y": 0,
            "attached_to_node_id": str(uuid.uuid4()),
        },
    )

    assert response.status_code == 404


# ----------------------------------------------------------- annotations


def annotation(key: str = "n", **extra) -> Element:
    return Element(key=key, kind=node_kinds.ANNOTATION, subtype=node_kinds.TEXT, **extra)


def test_an_annotation_may_float_free():
    """Plenty of notes are about the process rather than about one step."""
    vocabulary.check([annotation()])


def test_an_annotation_may_be_attached_to_an_activity():
    vocabulary.check([activity("work"), annotation("n", attached_to="work")])


def test_an_annotation_cannot_be_attached_to_a_gateway():
    router = Element(key="g", kind=node_kinds.GATEWAY, subtype=node_kinds.EXCLUSIVE)

    with pytest.raises(VocabularyError, match="only be attached to an activity"):
        vocabulary.check([router, annotation("n", attached_to="g")])


def test_annotations_do_not_count_against_the_boundary_limit():
    """A note does not compete for the element's edge."""
    vocabulary.check(
        [activity("work")]
        + [
            event(node_kinds.BOUNDARY_TIMER, f"b{i}", attached_to="work")
            for i in range(3)
        ]
        + [annotation(f"n{i}", attached_to="work") for i in range(5)]
    )


def test_an_annotation_keeps_no_interrupting_flag():
    cleaned = vocabulary.normalise(
        node_kinds.ANNOTATION, node_kinds.TEXT, {"interrupting": False}
    )

    assert "interrupting" not in cleaned
