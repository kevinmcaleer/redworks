"""Process hierarchy: what may become a subprocess, and what a link survives.

The interesting cases are all refusals. Turning a selection into a subprocess
is easy when the selection is a tidy run; the value of these tests is in the
selections that look reasonable and are not.
"""
import uuid
from datetime import datetime, timedelta, timezone

from app.models import Edge, Node, node_kinds
from app.services import hierarchy

BASE = datetime(2026, 8, 2, tzinfo=timezone.utc)
MAP = uuid.uuid4()


def node(label: str, seq=0, map_id=MAP, **extra):
    return Node(
        id=uuid.uuid4(),
        map_id=map_id,
        kind=node_kinds.ACTIVITY,
        subtype=node_kinds.NORMAL,
        label=label,
        order_index=seq,
        position_x=float(seq),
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


def chain(count: int):
    """A straight run of activities, each pointing at the next."""
    nodes = [node(f"Step {i}", seq=i) for i in range(count)]
    edges = [edge(a, b) for a, b in zip(nodes, nodes[1:])]
    return nodes, edges


# ------------------------------------------------------------ contiguity


def test_a_straight_run_may_become_a_subprocess():
    nodes, edges = chain(4)
    middle = [nodes[1].id, nodes[2].id]

    assert hierarchy.contiguity_refusal(nodes, edges, middle) is None


def test_two_disconnected_fragments_are_refused():
    """Two pieces of work are not one subprocess, however they were selected."""
    nodes, edges = chain(4)
    ends = [nodes[0].id, nodes[3].id]

    refusal = hierarchy.contiguity_refusal(nodes, edges, ends)

    assert refusal is not None
    assert "connected" in refusal.reason


def test_one_element_is_refused():
    nodes, edges = chain(3)

    refusal = hierarchy.contiguity_refusal(nodes, edges, [nodes[1].id])

    assert refusal is not None
    assert "at least two" in refusal.reason


def test_a_selection_the_flow_enters_twice_is_refused():
    """There would be no single first step to hand to the child level."""
    nodes, edges = chain(3)
    outside = node("Escalation", seq=9)
    edges.append(edge(outside, nodes[2]))

    refusal = hierarchy.contiguity_refusal(
        nodes + [outside], edges, [nodes[1].id, nodes[2].id]
    )

    assert refusal is not None
    assert "enters" in refusal.reason


def test_a_selection_the_flow_leaves_twice_is_refused():
    nodes, edges = chain(4)
    outside = node("Cancel", seq=9)
    edges.append(edge(nodes[1], outside))

    refusal = hierarchy.contiguity_refusal(
        nodes + [outside], edges, [nodes[1].id, nodes[2].id]
    )

    assert refusal is not None
    assert "leaves" in refusal.reason


def test_a_selection_containing_something_from_another_map_is_refused():
    nodes, edges = chain(3)
    stranger = node("Elsewhere", seq=1, map_id=uuid.uuid4())

    refusal = hierarchy.contiguity_refusal(
        nodes, edges, [nodes[0].id, stranger.id]
    )

    assert refusal is not None
    assert "not on this map" in refusal.reason


def test_a_run_that_loops_back_is_still_one_run():
    """Looping back is a fact about the process, not a reason to refuse."""
    nodes, edges = chain(3)
    edges.append(edge(nodes[2], nodes[1]))

    assert (
        hierarchy.contiguity_refusal(nodes, edges, [nodes[1].id, nodes[2].id]) is None
    )


# ------------------------------------------------------- ends of the run


def test_the_entry_is_the_step_the_flow_arrives_at():
    nodes, edges = chain(4)
    middle = [nodes[1].id, nodes[2].id]

    assert hierarchy.entry_node(nodes, edges, middle) == nodes[1].id
    assert hierarchy.exit_node(nodes, edges, middle) == nodes[2].id


def test_a_selection_with_nothing_around_it_still_has_ends():
    """A whole map made into a subprocess has no incoming line to read."""
    nodes, edges = chain(3)
    everything = [n.id for n in nodes]

    assert hierarchy.entry_node(nodes, edges, everything) == nodes[0].id
    assert hierarchy.exit_node(nodes, edges, everything) == nodes[2].id


# ------------------------------------------------------------- rewiring


def test_lines_crossing_the_boundary_move_to_the_subprocess():
    nodes, edges = chain(4)
    middle = [nodes[1].id, nodes[2].id]

    rewiring = hierarchy.rewiring_for(edges, middle)

    assert rewiring.redirect_to_subprocess == [edges[0].id]
    assert rewiring.redirect_from_subprocess == [edges[2].id]


def test_lines_inside_the_selection_are_left_alone():
    """They are the child process now."""
    nodes, edges = chain(4)
    middle = [nodes[1].id, nodes[2].id]

    rewiring = hierarchy.rewiring_for(edges, middle)

    assert edges[1].id not in rewiring.redirect_to_subprocess
    assert edges[1].id not in rewiring.redirect_from_subprocess


def test_the_new_subprocess_is_named_after_the_step_the_run_starts_at():
    """Not the first in outline order: the reader meets the entry step first."""
    nodes, edges = chain(3)
    nodes[2].order_index = -1

    assert (
        hierarchy.subprocess_label(nodes, edges, [nodes[1].id, nodes[2].id]) == "Step 1"
    )


def test_an_unnamed_selection_falls_back_to_a_generic_name():
    nodes = [node(None, seq=0), node(None, seq=1)]

    assert hierarchy.subprocess_label(nodes, [], [n.id for n in nodes]) == "Subprocess"


# --------------------------------------------------------------- nesting


def test_descendants_go_all_the_way_down():
    parent = node("Fulfil", seq=0)
    child = node("Pick", seq=1, parent_node_id=parent.id)
    grandchild = node("Scan", seq=2, parent_node_id=child.id)
    unrelated = node("Invoice", seq=3)

    found = hierarchy.descendants([parent, child, grandchild, unrelated], parent.id)

    assert {n.id for n in found} == {child.id, grandchild.id}


def test_a_node_with_no_children_has_no_descendants():
    lonely = node("Ship")

    assert hierarchy.descendants([lonely], lonely.id) == []


# ----------------------------------------------------------------- links


def test_linking_a_node_to_its_own_map_would_be_a_cycle():
    step = node("Check credit")

    assert hierarchy.would_cycle([step], step.id, MAP) is True


def test_linking_to_a_different_map_is_fine():
    step = node("Check credit")

    assert hierarchy.would_cycle([step], step.id, uuid.uuid4()) is False


def test_a_link_whose_target_was_deleted_is_flagged_not_forgotten():
    lost = node("Credit check", data={node_kinds.LINK_LOST: "Credit check"})
    live = node("Ship", linked_map_id=uuid.uuid4())

    assert hierarchy.dangling_links([lost, live]) == [lost]
    assert hierarchy.is_linked(live) is True
    assert hierarchy.is_linked(lost) is False
