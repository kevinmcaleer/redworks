"""The auto-layout engine.

Layout is a pure function over structure, so these are pure tests: no database,
no HTTP. What they pin down is that the same structure always produces the same
coordinates — which is the whole reason positions are computed rather than
remembered.
"""
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.models import Milestone, Node, Swimlane, node_kinds
from app.services import layout

BASE = datetime(2026, 8, 2, tzinfo=timezone.utc)


def node(
    label: str,
    kind: str = node_kinds.ACTIVITY,
    subtype: str = node_kinds.NORMAL,
    order_index: int = 0,
    seq: int = 0,
    **extra,
) -> Node:
    return Node(
        id=uuid.uuid4(),
        map_id=uuid.uuid4(),
        kind=kind,
        subtype=subtype,
        label=label,
        order_index=order_index,
        position_x=0,
        position_y=0,
        pinned=False,
        created_at=BASE + timedelta(seconds=seq),
        **extra,
    )


def milestone(name: str, order_index: int = 0) -> Milestone:
    return Milestone(
        id=uuid.uuid4(),
        map_id=uuid.uuid4(),
        name=name,
        order_index=order_index,
        created_at=BASE,
    )


def lane(name: str, order_index: int = 0) -> Swimlane:
    return Swimlane(
        id=uuid.uuid4(),
        map_id=uuid.uuid4(),
        name=name,
        order_index=order_index,
        created_at=BASE,
    )


def placed(placements, target) -> layout.Placement:
    return next(p for p in placements if p.node_id == target.id)


def test_an_empty_diagram_places_nothing():
    assert layout.compute_layout([], [], []) == []


def test_a_milestone_decides_the_column():
    first, second = milestone("Capture", 0), milestone("Fulfil", 1)
    a = node("A", milestone_id=first.id)
    b = node("B", milestone_id=second.id)

    result = layout.compute_layout([a, b], [first, second], [])

    assert placed(result, b).x - placed(result, a).x == layout.COLUMN_WIDTH


def test_a_lane_decides_the_row():
    ops, finance = lane("Ops", 0), lane("Finance", 1)
    a = node("A", swimlane_id=ops.id)
    b = node("B", swimlane_id=finance.id)

    result = layout.compute_layout([a, b], [], [ops, finance])

    assert placed(result, b).y - placed(result, a).y == layout.LANE_HEIGHT


def test_activities_sharing_a_cell_stack_downwards():
    """Same stage, same participant. They cannot occupy the same point."""
    stage, ops = milestone("Capture"), lane("Ops")
    a = node("A", order_index=0, seq=0, milestone_id=stage.id, swimlane_id=ops.id)
    b = node("B", order_index=1, seq=1, milestone_id=stage.id, swimlane_id=ops.id)

    result = layout.compute_layout([a, b], [stage], [ops])

    assert placed(result, a).x == placed(result, b).x
    assert placed(result, b).y - placed(result, a).y == layout.STACK_SPACING


def test_a_stack_follows_outline_order_not_arrival_order():
    stage, ops = milestone("Capture"), lane("Ops")
    # Created second but ordered first: the outline is what decides.
    first = node("First", order_index=0, seq=5, milestone_id=stage.id, swimlane_id=ops.id)
    second = node("Second", order_index=1, seq=0, milestone_id=stage.id, swimlane_id=ops.id)

    result = layout.compute_layout([second, first], [stage], [ops])

    assert placed(result, first).y < placed(result, second).y


def test_events_bracket_the_activity_columns():
    stage = milestone("Capture")
    start = node("Start", node_kinds.EVENT, node_kinds.START_NORMAL)
    end = node("End", node_kinds.EVENT, node_kinds.END_NORMAL)
    work = node("A", milestone_id=stage.id)

    result = layout.compute_layout([start, work, end], [stage], [lane("Ops")])

    assert placed(result, start).x < placed(result, work).x < placed(result, end).x


def test_events_sit_across_the_lanes_not_inside_one():
    """A start in one participant's lane claims that participant starts it."""
    lanes = [lane("Ops", 0), lane("Finance", 1)]
    start = node("Start", node_kinds.EVENT, node_kinds.START_NORMAL)

    result = layout.compute_layout([start], [], lanes)

    middle = (2 * layout.LANE_HEIGHT - layout.EVENT_SIZE) / 2
    assert placed(result, start).y == middle


def test_a_pinned_node_is_left_exactly_where_it_is():
    """A layout that moved pinned elements would make pinning meaningless."""
    stage, ops = milestone("Capture"), lane("Ops")
    fixed = node("Pinned", milestone_id=stage.id, swimlane_id=ops.id)
    fixed.pinned = True
    fixed.position_x, fixed.position_y = 1234, 5678

    result = layout.compute_layout([fixed], [stage], [ops])

    assert (placed(result, fixed).x, placed(result, fixed).y) == (1234, 5678)


def test_a_pinned_node_does_not_take_a_slot_from_the_others():
    """It is out of the flow, so the rest fill the cell as if it were absent."""
    stage, ops = milestone("Capture"), lane("Ops")
    fixed = node("Pinned", order_index=0, seq=0, milestone_id=stage.id, swimlane_id=ops.id)
    fixed.pinned = True
    fixed.position_x, fixed.position_y = 999, 999
    other = node("Other", order_index=1, seq=1, milestone_id=stage.id, swimlane_id=ops.id)

    result = layout.compute_layout([fixed, other], [stage], [ops])

    assert placed(result, other).y == layout._lane_y(0)


def test_an_activity_with_no_milestone_goes_after_the_named_ones():
    stage = milestone("Capture")
    inside = node("Inside", milestone_id=stage.id)
    loose = node("Loose")

    result = layout.compute_layout([inside, loose], [stage], [])

    assert placed(result, loose).x > placed(result, inside).x


def test_the_same_structure_always_gives_the_same_coordinates():
    """The property the whole approach rests on."""
    stage, ops = milestone("Capture"), lane("Ops")
    nodes = [
        node("A", order_index=0, seq=0, milestone_id=stage.id, swimlane_id=ops.id),
        node("B", order_index=1, seq=1, milestone_id=stage.id, swimlane_id=ops.id),
    ]

    once = layout.compute_layout(nodes, [stage], [ops])
    twice = layout.compute_layout(list(reversed(nodes)), [stage], [ops])

    assert sorted((p.node_id, p.x, p.y) for p in once) == sorted(
        (p.node_id, p.x, p.y) for p in twice
    )


def test_gateways_are_left_alone_until_they_are_real():
    """Roadmap 07 gives them a grid rule; inventing one now would be guessing."""
    gateway = node("Approved?", node_kinds.GATEWAY, node_kinds.EXCLUSIVE)
    gateway.position_x, gateway.position_y = 77, 88

    result = layout.compute_layout([gateway], [], [])

    assert (placed(result, gateway).x, placed(result, gateway).y) == (77, 88)


def test_apply_layout_writes_the_positions_and_counts_the_moves():
    stage, ops = milestone("Capture"), lane("Ops")
    moving = node("A", milestone_id=stage.id, swimlane_id=ops.id)

    moved = layout.apply_layout([moving], [stage], [ops])

    assert moved == 1
    assert moving.position_x == layout._column_x(1)
    assert moving.width == layout.NODE_WIDTH


def test_apply_layout_reports_nothing_moved_when_nothing_moves():
    stage, ops = milestone("Capture"), lane("Ops")
    settled = node("A", milestone_id=stage.id, swimlane_id=ops.id)
    layout.apply_layout([settled], [stage], [ops])

    assert layout.apply_layout([settled], [stage], [ops]) == 0


@pytest.mark.parametrize(
    "lanes,milestones,expected",
    [(0, 0, (2 * layout.COLUMN_WIDTH, layout.LANE_HEIGHT)),
     (2, 3, (5 * layout.COLUMN_WIDTH, 2 * layout.LANE_HEIGHT))],
)
def test_the_grid_reports_its_own_size(lanes, milestones, expected):
    assert layout.lane_span(lanes, milestones) == expected


def test_a_lane_grows_to_hold_its_fullest_cell():
    """A third stacked activity spilling into the next band reads as somebody
    else's work, which is the one thing lanes exist to say."""
    stage, ops = milestone("Capture"), lane("Ops")
    three = [
        node(f"A{i}", order_index=i, seq=i, milestone_id=stage.id, swimlane_id=ops.id)
        for i in range(3)
    ]

    height = layout.lane_height_for(three, [stage], [ops])

    result = layout.compute_layout(three, [stage], [ops])
    lowest = max(placed(result, n).y + layout.NODE_HEIGHT for n in three)
    assert lowest <= height, f"the stack reaches {lowest} in a band {height} tall"


def test_lanes_stay_the_standard_height_when_nothing_is_crowded():
    stage, ops = milestone("Capture"), lane("Ops")
    one = node("A", milestone_id=stage.id, swimlane_id=ops.id)

    assert layout.lane_height_for([one], [stage], [ops]) == layout.LANE_HEIGHT


def test_a_taller_band_pushes_the_next_lane_down():
    stage = milestone("Capture")
    ops, finance = lane("Ops", 0), lane("Finance", 1)
    crowded = [
        node(f"A{i}", order_index=i, seq=i, milestone_id=stage.id, swimlane_id=ops.id)
        for i in range(3)
    ]
    below = node("B", order_index=9, seq=9, milestone_id=stage.id, swimlane_id=finance.id)

    result = layout.compute_layout([*crowded, below], [stage], [ops, finance])

    lowest_in_ops = max(placed(result, n).y + layout.NODE_HEIGHT for n in crowded)
    assert placed(result, below).y >= lowest_in_ops


def test_an_empty_map_still_reports_a_lane_height():
    assert layout.lane_height_for([], [], []) == layout.LANE_HEIGHT
