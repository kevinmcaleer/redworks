"""Server-side Mermaid rendering of a process map.

Mirrors ``frontend/src/utils/mermaidGenerator.ts`` so an export fetched from the
API matches what the editor's Mermaid pane shows. The two implementations are
kept deliberately small and are covered by equivalent tests on both sides; if
they drift, the tests are what should catch it.
"""
import re

from app.models import Edge, Milestone, Node, node_kinds
from app.services import hierarchy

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


#: Mermaid's shape vocabulary is smaller than BPMN's, so several element types
#: share a shape and are told apart by a prefix on the label instead. That is
#: honest about what Mermaid can express — the canvas is the source of truth and
#: this is a best-effort export, as it has been since Roadmap 01.
_PREFIXES = {
    (node_kinds.ACTIVITY, node_kinds.DECISION): "Decision: ",
    (node_kinds.ACTIVITY, node_kinds.USER): "User: ",
    (node_kinds.ACTIVITY, node_kinds.ROBOT): "Robot: ",
    (node_kinds.ACTIVITY, node_kinds.CHECK): "Check: ",
    (node_kinds.ACTIVITY, node_kinds.WAIT): "Wait: ",
    (node_kinds.ACTIVITY, node_kinds.MESSAGE): "Message: ",
    (node_kinds.EVENT, node_kinds.START_MESSAGE): "Message: ",
    (node_kinds.EVENT, node_kinds.START_TIMER): "Timer: ",
    (node_kinds.EVENT, node_kinds.END_MESSAGE): "Message: ",
    (node_kinds.EVENT, node_kinds.END_ERROR): "Error: ",
    (node_kinds.EVENT, node_kinds.INTERMEDIATE_MESSAGE): "Message: ",
    (node_kinds.EVENT, node_kinds.INTERMEDIATE_TIMER): "Timer: ",
    (node_kinds.EVENT, node_kinds.BOUNDARY_MESSAGE): "Message: ",
    (node_kinds.EVENT, node_kinds.BOUNDARY_TIMER): "Timer: ",
    (node_kinds.EVENT, node_kinds.BOUNDARY_ERROR): "Error: ",
}

#: Suffixes for what is written on the element rather than what it is.
_LOOP_SUFFIX = {
    node_kinds.LOOP_SIMPLE: " ↻",
    node_kinds.LOOP_MULTI_INSTANCE: " ⫴",
}


def _decorated_label(node: Node) -> str:
    """The label as Mermaid should show it, with what the shape cannot say."""
    label = _node_label(node)
    prefix = _PREFIXES.get((node.kind, node.subtype), "")

    data = node.data or {}
    marker = data.get(node_kinds.LOOP_MARKER)
    suffix = _LOOP_SUFFIX.get(marker, "") if node.kind == node_kinds.ACTIVITY else ""

    # A step that calls another process, and one whose target has been
    # deleted. Mermaid has no shape for either, so the fact rides on the label
    # rather than being dropped — a linked process drawn as an ordinary task
    # would claim the detail lives here when it does not.
    if node.linked_map_id is not None:
        suffix += " ↗"
    elif data.get(node_kinds.LINK_LOST):
        suffix += " ⚠"

    party = data.get(node_kinds.EXTERNAL_PARTICIPANT)
    if node_kinds.carries_message(node.kind, node.subtype) and isinstance(party, str):
        cleaned = escape_label(party)
        if cleaned:
            suffix += f" ({cleaned})"

    return f"{prefix}{label}{suffix}"


def _node_definition(node: Node, alias: str, indent: str = "  ") -> str:
    """One node's Mermaid shape.

    Keyed on (kind, subtype). An unrecognised pair falls through to the plain
    activity box, so a map authored by a newer version still renders.
    """
    label = _decorated_label(node)
    shapes = {
        (node_kinds.GATEWAY, node_kinds.EXCLUSIVE): f'{alias}{{"{label}"}}',
        (node_kinds.GATEWAY, node_kinds.PARALLEL): f'{alias}{{"{label}"}}',
        (node_kinds.GATEWAY, node_kinds.INCLUSIVE): f'{alias}{{"{label}"}}',
        (node_kinds.ACTIVITY, node_kinds.SERVICE): f'{alias}[/"{label}"/]',
        (node_kinds.ACTIVITY, node_kinds.SUBPROCESS): f'{alias}[["{label}"]]',
    }
    if node.kind == node_kinds.EVENT:
        # Circles, as BPMN draws every event. Which kind of event it is rides
        # on the prefix, because Mermaid has one circle.
        return indent + f'{alias}(("{label}"))'
    if node.kind == node_kinds.ANNOTATION:
        # An asymmetric flag, which is the only shape Mermaid has that reads as
        # "not part of the flow" — which an annotation is not.
        return indent + f'{alias}>"{label}"]'
    return indent + shapes.get((node.kind, node.subtype), f'{alias}["{label}"]')


def _edge_definition(edge: Edge, aliases: dict) -> str:
    source = aliases[edge.source_node_id]
    target = aliases[edge.target_node_id]
    if not edge.label:
        return f"  {source} --> {target}"
    return f'  {source} -->|"{escape_label(edge.label)}"| {target}'


def _attachment_definition(node: Node, aliases: dict) -> str:
    """A boundary event drawn as a dotted line back to its activity.

    Mermaid cannot draw an event sitting on an activity's edge, so the
    attachment is shown as the relationship it is rather than being dropped —
    an unattached exception event would read as part of the main flow.
    """
    return f"  {aliases[node.attached_to_node_id]} -.- {aliases[node.id]}"


def _diagram_lines(
    parent_id, nodes: list[Node], aliases: dict, indent: str
) -> list[str]:
    """Nodes at one level, with an expanded subprocess drawn as a subgraph.

    A subgraph here and indentation in the discovery map is not an
    inconsistency: the outline shows one level of indent for a step that has
    steps, while the diagram has to show flow lines crossing into and out of
    the subprocess, and a box is the only thing in Mermaid that they can cross.
    """
    lines = []
    for node in nodes:
        if node.parent_node_id != parent_id:
            continue
        alias = aliases[node.id]
        children = [c for c in nodes if c.parent_node_id == node.id]
        if children:
            lines.append(f'{indent}subgraph {alias}["{_decorated_label(node)}"]')
            lines += _diagram_lines(node.id, nodes, aliases, indent + "  ")
            lines.append(f"{indent}end")
        else:
            lines.append(_node_definition(node, alias, indent))
    return lines


def generate_mermaid(nodes: list[Node], edges: list[Edge]) -> str:
    """Render a flowchart. Node ids become short aliases so the output stays
    readable — raw UUIDs are valid Mermaid but unreadable in a diff.

    What is inside a collapsed subprocess is left out entirely: collapsing is
    how a map says "read this as one step", and an export that ignored that
    would not be the diagram the modeller arranged.
    """
    shown = hierarchy.visible(nodes)
    aliases = {node.id: f"n{index}" for index, node in enumerate(shown, start=1)}

    lines = ["flowchart LR"]
    lines += _diagram_lines(None, shown, aliases, "  ")
    # Work nested under something not on this map — a fragment left behind by
    # an edit elsewhere — still gets drawn, at the top level, rather than
    # silently disappearing from the export.
    parents = {node.id for node in shown}
    lines += [
        _node_definition(node, aliases[node.id])
        for node in shown
        if node.parent_node_id is not None and node.parent_node_id not in parents
    ]
    lines.append("")
    lines += [
        _edge_definition(edge, aliases)
        for edge in edges
        if edge.source_node_id in aliases and edge.target_node_id in aliases
    ]
    lines += [
        _attachment_definition(node, aliases)
        for node in shown
        if node.attached_to_node_id in aliases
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
