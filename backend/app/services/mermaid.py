"""Server-side Mermaid rendering of a process map.

Mirrors ``frontend/src/utils/mermaidGenerator.ts`` so an export fetched from the
API matches what the editor's Mermaid pane shows. The two implementations are
kept deliberately small and are covered by equivalent tests on both sides; if
they drift, the tests are what should catch it.
"""
import re

from app.models import Edge, Milestone, Node, node_kinds

_NEWLINES = re.compile(r"\s*[\r\n]+\s*")


def escape_label(label: str) -> str:
    """Make a label safe to embed in Mermaid source.

    Double quotes would close the label early and pipes terminate an edge
    label's ``|...|`` delimiters. Mermaid renders ``#124;`` as a literal pipe,
    so the character survives rather than being dropped.
    """
    return _NEWLINES.sub(" ", label.replace('"', "'").replace("|", "#124;")).strip()


def _node_label(node: Node) -> str:
    return escape_label(node.label or str(node.id))


def _node_definition(node: Node, alias: str, indent: str = "  ") -> str:
    """One node's Mermaid shape.

    Keyed on (kind, subtype). An unrecognised pair falls through to the plain
    activity box, so a map authored by a newer version still renders.
    """
    label = _node_label(node)
    shapes = {
        (node_kinds.EVENT, node_kinds.START_NORMAL): f'{alias}(("{label}"))',
        (node_kinds.EVENT, node_kinds.END_NORMAL): f'{alias}(("{label}"))',
        (node_kinds.GATEWAY, node_kinds.EXCLUSIVE): f'{alias}{{"{label}"}}',
        (node_kinds.ACTIVITY, node_kinds.SERVICE): f'{alias}[/"{label}"/]',
        (node_kinds.ACTIVITY, node_kinds.SUBPROCESS): f'{alias}[["{label}"]]',
    }
    return indent + shapes.get((node.kind, node.subtype), f'{alias}["{label}"]')


def _edge_definition(edge: Edge, aliases: dict) -> str:
    source = aliases[edge.source_node_id]
    target = aliases[edge.target_node_id]
    if not edge.label:
        return f"  {source} --> {target}"
    return f'  {source} -->|"{escape_label(edge.label)}"| {target}'


def generate_mermaid(nodes: list[Node], edges: list[Edge]) -> str:
    """Render a flowchart. Node ids become short aliases so the output stays
    readable — raw UUIDs are valid Mermaid but unreadable in a diff."""
    aliases = {node.id: f"n{index}" for index, node in enumerate(nodes, start=1)}

    lines = ["flowchart LR"]
    lines += [_node_definition(node, aliases[node.id]) for node in nodes]
    lines.append("")
    lines += [
        _edge_definition(edge, aliases)
        for edge in edges
        if edge.source_node_id in aliases and edge.target_node_id in aliases
    ]
    return "\n".join(lines)


# ------------------------------------------------------- the discovery map


def _sorted_children(parent_id, nodes: list[Node]) -> list[Node]:
    return sorted(
        (node for node in nodes if node.parent_node_id == parent_id),
        key=lambda node: (node.order_index, node.created_at),
    )


def _activity_lines(
    parent_id, nodes: list[Node], aliases: dict, depth: int
) -> list[str]:
    """One activity per line, its children indented beneath it.

    Nesting is expressed by indentation rather than by a subgraph per parent:
    a subgraph would draw a box around every activity that happens to have
    steps, which is a lot of boxes for something the outline shows as one
    level of indent.
    """
    lines = []
    for node in _sorted_children(parent_id, nodes):
        lines.append(_node_definition(node, aliases[node.id], "  " * (depth + 1)))
        lines += _activity_lines(node.id, nodes, aliases, depth + 1)
    return lines


def generate_discovery_mermaid(
    milestones: list[Milestone], nodes: list[Node]
) -> str:
    """Render the discovery map: a subgraph per milestone, activities inside.

    Only activities appear — the discovery map is a list of work, so gateways
    and events are the diagram's business. Activities in no milestone are
    grouped last under "Unassigned", the same place the editor shows them,
    rather than being left out of the picture entirely.
    """
    activities = [node for node in nodes if node.is_activity]
    aliases = {node.id: f"a{index}" for index, node in enumerate(activities, start=1)}

    lines = ["flowchart TB"]
    ordered = sorted(milestones, key=lambda m: (m.order_index, m.created_at))

    for index, milestone in enumerate(ordered, start=1):
        in_milestone = [n for n in activities if n.milestone_id == milestone.id]
        lines.append(f'  subgraph m{index}["{escape_label(milestone.name)}"]')
        lines += _activity_lines(None, in_milestone, aliases, 1)
        lines.append("  end")

    unassigned = [n for n in activities if n.milestone_id is None]
    if unassigned:
        lines.append('  subgraph unassigned["Unassigned"]')
        lines += _activity_lines(None, unassigned, aliases, 1)
        lines.append("  end")

    return "\n".join(lines)
