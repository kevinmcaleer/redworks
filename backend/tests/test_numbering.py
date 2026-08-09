"""Activity numbers.

A number gives people something short to say in a room. These pin down where it
comes from, what it skips, and what happens when two elements claim the same
one.
"""
import uuid
from datetime import datetime, timedelta, timezone

from app.models import Edge, Node, node_kinds
from app.services import numbering
from tests.conftest import requires_db

BASE = datetime(2026, 8, 2, tzinfo=timezone.utc)


def node(label: str, kind=node_kinds.ACTIVITY, subtype=node_kinds.NORMAL, seq=0, **extra):
    return Node(
        id=uuid.uuid4(),
        map_id=uuid.uuid4(),
        kind=kind,
        subtype=subtype,
        label=label,
        order_index=seq,
        position_x=0,
        position_y=0,
        created_at=BASE + timedelta(seconds=seq),
        **extra,
    )


def edge(source, target):
    return Edge(
        id=uuid.uuid4(),
        map_id=source.map_id,
        source_node_id=source.id,
        target_node_id=target.id,
        created_at=BASE,
    )


def numbers_of(result, *nodes):
    by_id = {entry.node_id: entry.number for entry in result}
    return [by_id[n.id] for n in nodes]


def test_an_empty_diagram_numbers_nothing():
    assert numbering.number_activities([], []) == []


def test_activities_are_numbered_in_flow_order():
    """The number should say where in the *process* something is."""
    start = node("Start", node_kinds.EVENT, node_kinds.START_NORMAL, seq=0)
    a, b, c = node("A", seq=1), node("B", seq=2), node("C", seq=3)

    result = numbering.number_activities(
        [start, a, b, c], [edge(start, a), edge(a, b), edge(b, c)]
    )

    assert numbers_of(result, a, b, c) == ["1", "2", "3"]


def test_flow_order_beats_the_order_things_were_created():
    """A step inserted later still numbers by where it sits in the process."""
    start = node("Start", node_kinds.EVENT, node_kinds.START_NORMAL, seq=0)
    first, second = node("First", seq=9), node("Second", seq=1)

    result = numbering.number_activities(
        [start, first, second], [edge(start, first), edge(first, second)]
    )

    assert numbers_of(result, first, second) == ["1", "2"]


def test_gateways_and_events_take_no_number():
    """A gateway is a question and an event is a moment; neither is a step."""
    start = node("Start", node_kinds.EVENT, node_kinds.START_NORMAL, seq=0)
    router = node("Which?", node_kinds.GATEWAY, node_kinds.EXCLUSIVE, seq=1)
    work = node("Work", seq=2)

    result = numbering.number_activities(
        [start, router, work], [edge(start, router), edge(router, work)]
    )

    assert [entry.node_id for entry in result] == [work.id]
    assert numbers_of(result, work) == ["1"]


def test_annotations_take_no_number():
    """A note is not part of the process at all."""
    note = node("Remember", node_kinds.ANNOTATION, node_kinds.TEXT, seq=0)
    work = node("Work", seq=1)

    result = numbering.number_activities([note, work], [])

    assert [entry.node_id for entry in result] == [work.id]


def test_a_custom_number_wins():
    start = node("Start", node_kinds.EVENT, node_kinds.START_NORMAL, seq=0)
    a = node("A", seq=1, custom_number="3a")
    b = node("B", seq=2)

    result = numbering.number_activities([start, a, b], [edge(start, a), edge(a, b)])

    assert numbers_of(result, a, b) == ["3a", "1"]


def test_a_custom_number_leaves_no_hole_in_the_sequence():
    """Derived numbers count only the activities that take one."""
    start = node("Start", node_kinds.EVENT, node_kinds.START_NORMAL, seq=0)
    a = node("A", seq=1)
    b = node("B", seq=2, custom_number="2.1")
    c = node("C", seq=3)

    result = numbering.number_activities(
        [start, a, b, c], [edge(start, a), edge(a, b), edge(b, c)]
    )

    assert numbers_of(result, a, b, c) == ["1", "2.1", "2"]


def test_a_blank_custom_number_falls_back_to_the_derived_one():
    a = node("A", seq=0, custom_number="   ")

    result = numbering.number_activities([a], [])

    assert numbers_of(result, a) == ["1"]
    assert result[0].custom is False


def test_two_custom_numbers_that_clash_are_both_flagged():
    """A clash is the modeller's decision; renumbering would make it for them."""
    a = node("A", seq=0, custom_number="4")
    b = node("B", seq=1, custom_number="4")

    result = numbering.number_activities([a, b], [])

    assert all(entry.duplicate for entry in result)
    assert numbering.duplicates(result) == ["4"]


def test_a_custom_number_clashing_with_a_derived_one_is_flagged():
    start = node("Start", node_kinds.EVENT, node_kinds.START_NORMAL, seq=0)
    a = node("A", seq=1)
    b = node("B", seq=2, custom_number="1")

    result = numbering.number_activities([start, a, b], [edge(start, a), edge(a, b)])

    assert numbering.duplicates(result) == ["1"]


def test_nothing_is_flagged_when_nothing_clashes():
    a, b = node("A", seq=0), node("B", seq=1)

    assert numbering.duplicates(numbering.number_activities([a, b], [])) == []


def test_work_the_flow_never_reaches_is_still_numbered():
    """Unreachable work is still work, and still needs something to call it."""
    start = node("Start", node_kinds.EVENT, node_kinds.START_NORMAL, seq=0)
    connected = node("Connected", seq=1)
    stranded = node("Stranded", seq=2)

    result = numbering.number_activities(
        [start, connected, stranded], [edge(start, connected)]
    )

    assert numbers_of(result, connected, stranded) == ["1", "2"]


def test_a_diagram_with_no_start_still_numbers_everything():
    a, b = node("A", seq=0), node("B", seq=1)

    result = numbering.number_activities([a, b], [edge(a, b)])

    assert numbers_of(result, a, b) == ["1", "2"]


def test_a_loop_in_the_flow_does_not_hang():
    """Walking a cycle has to stop, or the numbering never returns."""
    start = node("Start", node_kinds.EVENT, node_kinds.START_NORMAL, seq=0)
    a, b = node("A", seq=1), node("B", seq=2)

    result = numbering.number_activities(
        [start, a, b], [edge(start, a), edge(a, b), edge(b, a)]
    )

    assert numbers_of(result, a, b) == ["1", "2"]


@requires_db
async def test_the_numbering_endpoint_reports_numbers_and_clashes(client, process_map):
    await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "nodes": [
                {"local_id": "s", "kind": "event", "subtype": "start_normal", "position_x": 0, "position_y": 0},
                {"local_id": "a", "kind": "activity", "subtype": "normal", "label": "A", "position_x": 1, "position_y": 0},
                {"local_id": "b", "kind": "activity", "subtype": "normal", "label": "B", "custom_number": "1", "position_x": 2, "position_y": 0},
            ],
            "edges": [
                {"local_id": "e1", "source_local_id": "s", "target_local_id": "a"},
                {"local_id": "e2", "source_local_id": "a", "target_local_id": "b"},
            ],
        },
    )

    response = await client.get(f"/api/maps/{process_map.id}/numbering")

    assert response.status_code == 200
    body = response.json()
    assert body["duplicates"] == ["1"]
    assert body["show_numbering"] is False
    assert all(entry["duplicate"] for entry in body["numbers"])


@requires_db
async def test_numbering_can_be_switched_on_for_a_blueprint(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}", json={"show_numbering": True}
    )

    assert response.status_code == 200
    assert response.json()["show_numbering"] is True
    numbering_view = (await client.get(f"/api/maps/{process_map.id}/numbering")).json()
    assert numbering_view["show_numbering"] is True


@requires_db
async def test_a_custom_number_survives_a_canvas_save(client, process_map):
    await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "nodes": [
                {"local_id": "a", "kind": "activity", "subtype": "normal", "custom_number": "3a", "position_x": 0, "position_y": 0},
            ],
        },
    )

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()

    assert canvas["nodes"][0]["custom_number"] == "3a"
