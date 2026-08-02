"""Server-side Mermaid rendering of a process map.

Mirrors ``frontend/src/utils/mermaidGenerator.ts`` so an export fetched from the
API matches what the editor's Mermaid pane shows. The two implementations are
kept deliberately small and are covered by equivalent tests on both sides; if
they drift, the tests are what should catch it.
"""
import re

from app.models import Edge, Node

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


def _node_definition(node: Node, alias: str) -> str:
    label = _node_label(node)
    shapes = {
        "start": f'{alias}(("{label}"))',
        "end": f'{alias}(("{label}"))',
        "decision": f'{alias}{{"{label}"}}',
        "system": f'{alias}[/"{label}"/]',
        "subprocess": f'{alias}[["{label}"]]',
    }
    return "  " + shapes.get(node.type, f'{alias}["{label}"]')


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
