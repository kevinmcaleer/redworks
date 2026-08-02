"""Server-side Mermaid export.

Mirrors frontend/src/utils/mermaidGenerator.test.ts — the two implementations
must agree, and these are the tests that catch it if they drift.
"""
import uuid

import pytest

from app.models import Edge, Node
from app.services.mermaid import escape_label, generate_mermaid
from tests.conftest import requires_db


def node(node_type: str, label: str | None = None) -> Node:
    return Node(
        id=uuid.uuid4(),
        map_id=uuid.uuid4(),
        type=node_type,
        label=label,
        position_x=0,
        position_y=0,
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
                    "type": "start",
                    "label": "Go",
                    "position_x": 0,
                    "position_y": 0,
                },
                {
                    "local_id": "b",
                    "type": "task",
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
