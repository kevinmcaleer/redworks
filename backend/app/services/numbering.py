"""Activity numbers.

A number gives people something short to say. "Step 4" is how a process gets
discussed in a room, and a diagram without numbers forces everyone to read the
labels aloud.

Two sources, in order of authority:

* **A custom number**, if the modeller set one. Free text, because real
  numbering schemes look like "3a" and "2.1".
* **Position in the flow**, otherwise. Walked from the start event rather than
  read off coordinates, because the number should say where in the *process*
  something is, not where on the canvas it was dropped.

Duplicates are flagged, never resolved. A clash between two custom numbers is a
decision the modeller has to make; renumbering silently would make it for them
and lose the one they typed.
"""
from dataclasses import dataclass

from app.models import Edge, Node, node_kinds


@dataclass(frozen=True)
class Numbered:
    node_id: object
    number: str
    #: True when another element claims the same number.
    duplicate: bool
    #: True when the modeller typed this rather than it being derived.
    custom: bool


def _flow_order(nodes: list[Node], edges: list[Edge]) -> list[Node]:
    """Activities in the order the flow reaches them.

    Walked from the start event so the numbers follow the process. Anything the
    walk never reaches — a fragment someone drew off to one side, or a diagram
    with no start — comes after, in outline order, because unreachable work is
    still work and still deserves a number.
    """
    activities = {n.id: n for n in nodes if n.kind == node_kinds.ACTIVITY}
    successors: dict = {}
    for edge in edges:
        successors.setdefault(edge.source_node_id, []).append(edge.target_node_id)

    starts = [
        n for n in nodes
        if node_kinds.is_start(n.kind, n.subtype)
    ]

    ordered: list[Node] = []
    seen: set = set()

    def walk(node_id) -> None:
        if node_id in seen:
            return
        seen.add(node_id)
        if node_id in activities:
            ordered.append(activities[node_id])
        for target in successors.get(node_id, []):
            walk(target)

    for start in sorted(starts, key=lambda n: (n.order_index, n.created_at, n.id)):
        walk(start.id)

    remaining = [
        node for node in sorted(
            activities.values(), key=lambda n: (n.order_index, n.created_at, n.id)
        )
        if node.id not in seen
    ]
    return ordered + remaining


def number_activities(nodes: list[Node], edges: list[Edge]) -> list[Numbered]:
    """Assign every activity a number, flagging any that clash.

    Only activities are numbered. A gateway is a question rather than a step,
    an event is a moment rather than a step, and an annotation is not part of
    the process at all — numbering them would make "step 4" ambiguous, which is
    the one thing a number is for.
    """
    ordered = _flow_order(nodes, edges)

    assigned: list[tuple[Node, str, bool]] = []
    position = 0
    for node in ordered:
        custom = (node.custom_number or "").strip()
        if custom:
            assigned.append((node, custom, True))
        else:
            # Derived numbers count only the activities that take one, so a
            # custom "3a" does not leave a hole in the sequence around it.
            position += 1
            assigned.append((node, str(position), False))

    counts: dict[str, int] = {}
    for _, number, _custom in assigned:
        counts[number] = counts.get(number, 0) + 1

    return [
        Numbered(
            node_id=node.id,
            number=number,
            duplicate=counts[number] > 1,
            custom=custom,
        )
        for node, number, custom in assigned
    ]


def duplicates(numbered: list[Numbered]) -> list[str]:
    """The numbers claimed by more than one element, in the order they appear."""
    seen: list[str] = []
    for entry in numbered:
        if entry.duplicate and entry.number not in seen:
            seen.append(entry.number)
    return seen
