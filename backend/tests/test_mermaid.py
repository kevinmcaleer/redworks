"""Server-side Mermaid export.

Mirrors frontend/src/utils/mermaidGenerator.test.ts — the two implementations
must agree, and these are the tests that catch it if they drift.
"""
import uuid
from datetime import datetime, timezone

import pytest

from app.models import Edge, Milestone, Node, node_kinds
from app.services.mermaid import (
    escape_label,
    generate_discovery_mermaid,
    generate_mermaid,
)
from tests.conftest import requires_db


def node(node_type: str, label: str | None = None, **outline) -> Node:
    """Build a node from a pre-005 type name, which reads better in a shape test.

    ``node_kinds.from_legacy_type`` is the same translation migration 005
    applies, so the shape table below stays comparable with the one the old
    single-column vocabulary produced.
    """
    kind, subtype = node_kinds.from_legacy_type(node_type)
    return Node(
        id=uuid.uuid4(),
        map_id=uuid.uuid4(),
        kind=kind,
        subtype=subtype,
        label=label,
        position_x=0,
        position_y=0,
        created_at=datetime(2026, 8, 2, tzinfo=timezone.utc),
        **outline,
    )


def edge(source: Node, target: Node, label: str | None = None) -> Edge:
    return Edge(
        id=uuid.uuid4(),
        map_id=source.map_id,
        source_node_id=source.id,
        target_node_id=target.id,
        label=label,
    )


def test_empty_map_is_just_a_header():
    assert generate_mermaid([], []) == "flowchart LR\n"


@pytest.mark.parametrize(
    "node_type,expected",
    [
        ("start", 'n1(("Begin"))'),
        ("end", 'n1(("Begin"))'),
        ("task", 'n1["Begin"]'),
        ("decision", 'n1{"Begin"}'),
        ("system", 'n1[/"Begin"/]'),
        ("subprocess", 'n1[["Begin"]]'),
        ("unknown-kind", 'n1["Begin"]'),
    ],
)
def test_node_shapes(node_type, expected):
    assert expected in generate_mermaid([node(node_type, "Begin")], [])


def test_start_and_end_keep_custom_labels():
    """Matches frontend issue #6 — labels must not be hardcoded."""
    output = generate_mermaid(
        [node("start", "Order received"), node("end", "Order shipped")], []
    )

    assert 'n1(("Order received"))' in output
    assert 'n2(("Order shipped"))' in output
    assert '"Start"' not in output
    assert '"End"' not in output


def test_node_without_label_falls_back_to_its_id():
    n = node("task")

    assert str(n.id) in generate_mermaid([n], [])


def test_unlabelled_edge_has_no_pipes():
    a, b = node("task", "A"), node("task", "B")

    assert "  n1 --> n2" in generate_mermaid([a, b], [edge(a, b)])


def test_labelled_edge_is_quoted():
    a, b = node("task", "A"), node("task", "B")

    assert '  n1 -->|"Yes"| n2' in generate_mermaid([a, b], [edge(a, b, "Yes")])


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("Yes | fast track", "Yes #124; fast track"),
        ('Say "hello"', "Say 'hello'"),
        ("Line one\nLine two", "Line one Line two"),
        ("Yes\r\nreally", "Yes really"),
        ("  Padded  ", "Padded"),
    ],
)
def test_escape_label(raw, expected):
    """Matches frontend issue #7 — pipes, quotes and newlines."""
    assert escape_label(raw) == expected


def test_pipe_in_edge_label_does_not_break_the_diagram():
    a, b = node("task", "A"), node("task", "B")

    output = generate_mermaid([a, b], [edge(a, b, "Yes | fast track")])

    assert '  n1 -->|"Yes #124; fast track"| n2' in output


def test_edge_to_a_missing_node_is_skipped():
    """A dangling edge must not emit a reference to an undefined alias."""
    a, b = node("task", "A"), node("task", "B")
    orphan = edge(a, b)

    output = generate_mermaid([a], [orphan])

    assert "-->" not in output


def test_full_flow_output():
    start, task, end = node("start", "Start"), node("task", "Review"), node("end", "End")

    output = generate_mermaid(
        [start, task, end], [edge(start, task), edge(task, end, "Done")]
    )

    assert output == "\n".join(
        [
            "flowchart LR",
            '  n1(("Start"))',
            '  n2["Review"]',
            '  n3(("End"))',
            "",
            "  n1 --> n2",
            '  n2 -->|"Done"| n3',
        ]
    )


@requires_db
async def test_mermaid_endpoint_renders_saved_canvas(client, process_map):
    await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "swimlanes": [],
            "nodes": [
                {
                    "local_id": "a",
                    "kind": "event", "subtype": "start_normal",
                    "label": "Go",
                    "position_x": 0,
                    "position_y": 0,
                },
                {
                    "local_id": "b",
                    "kind": "activity", "subtype": "normal",
                    "label": "Do | it",
                    "position_x": 1,
                    "position_y": 0,
                },
            ],
            "edges": [
                {
                    "local_id": "e",
                    "source_local_id": "a",
                    "target_local_id": "b",
                    "label": "Yes",
                }
            ],
        },
    )

    response = await client.get(f"/api/maps/{process_map.id}/mermaid")

    assert response.status_code == 200
    mermaid = response.json()["mermaid"]
    assert mermaid.startswith("flowchart LR")
    assert '(("Go"))' in mermaid
    assert '["Do #124; it"]' in mermaid
    assert '-->|"Yes"|' in mermaid


@requires_db
async def test_mermaid_endpoint_on_unknown_map_404s(client):
    response = await client.get(f"/api/maps/{uuid.uuid4()}/mermaid")

    assert response.status_code == 404


# ------------------------------------------------------------ discovery map


def stage(name: str, order_index: int = 0) -> Milestone:
    return Milestone(
        id=uuid.uuid4(),
        map_id=uuid.uuid4(),
        name=name,
        order_index=order_index,
        created_at=datetime(2026, 8, 2, tzinfo=timezone.utc),
    )


def test_an_empty_discovery_map_is_just_a_header():
    assert generate_discovery_mermaid([], []) == "flowchart TB"


def test_a_milestone_becomes_a_subgraph_holding_its_activities():
    capture = stage("Capture")
    first = node("task", "Take the order", milestone_id=capture.id, order_index=0)
    second = node("task", "Check stock", milestone_id=capture.id, order_index=1)

    output = generate_discovery_mermaid([capture], [first, second])

    assert output == "\n".join(
        [
            "flowchart TB",
            '  subgraph m1["Capture"]',
            '    a1["Take the order"]',
            '    a2["Check stock"]',
            "  end",
        ]
    )


def test_children_are_indented_under_their_parent():
    capture = stage("Capture")
    parent = node("task", "Pack", milestone_id=capture.id)
    child = node(
        "task", "Print label", milestone_id=capture.id, parent_node_id=parent.id
    )

    output = generate_discovery_mermaid([capture], [parent, child])

    assert '    a1["Pack"]' in output
    assert '      a2["Print label"]' in output


def test_milestones_render_in_their_stated_order():
    output = generate_discovery_mermaid([stage("Second", 1), stage("First", 0)], [])

    assert output.index('"First"') < output.index('"Second"')


def test_gateways_and_events_stay_out_of_the_discovery_map():
    """It is a list of work, so only work appears on it."""
    capture = stage("Capture")
    output = generate_discovery_mermaid(
        [capture],
        [
            node("task", "Real work", milestone_id=capture.id),
            node("decision", "Approved?", milestone_id=capture.id),
            node("start", "Begin", milestone_id=capture.id),
        ],
    )

    assert '"Real work"' in output
    assert "Approved?" not in output
    assert "Begin" not in output


def test_activities_in_no_milestone_are_shown_rather_than_dropped():
    """They exist; leaving them out of the picture would hide real work."""
    output = generate_discovery_mermaid([stage("Capture")], [node("task", "Loose")])

    assert '  subgraph unassigned["Unassigned"]' in output
    assert '    a1["Loose"]' in output


def test_a_milestone_name_with_a_quote_does_not_break_the_diagram():
    output = generate_discovery_mermaid([stage('The "urgent" path')], [])

    assert "The 'urgent' path" in output
