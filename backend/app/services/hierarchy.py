"""Process hierarchy: subprocesses and linked processes.

Real process landscapes are levels, not one enormous canvas. Two ways down:

* A **subprocess** holds detail inside the same map. Its steps are nodes with
  ``parent_node_id`` set, which is the same nesting the discovery map's outline
  writes when you press Tab — one structure, two views of it.
* A **linked process** points at another map through ``linked_map_id``. That is
  BPMN's call activity: the child is a process in its own right and can be
  called from several parents, so it is referenced rather than contained.

The rules live here as functions over lists so they can be tested without a
database, and so the API layer is left doing only what it is for: loading rows,
applying a decision and saving.
"""
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Edge, Node, ProcessMap, node_kinds


@dataclass(frozen=True)
class Refusal:
    """Why a selection cannot become a subprocess.

    A refusal carries its own explanation because the person who made the
    selection is the only one who can fix it, and "invalid selection" tells
    them nothing about what to do next.
    """

    reason: str


def descendants(nodes: list[Node], parent_id) -> list[Node]:
    """Everything nested under a node, at any depth."""
    children = [n for n in nodes if n.parent_node_id == parent_id]
    found = list(children)
    for child in children:
        found += descendants(nodes, child.id)
    return found


def is_collapsed(node: Node) -> bool:
    """Whether a subprocess is drawn shut."""
    return bool((node.data or {}).get(node_kinds.COLLAPSED))


def hidden_by_collapse(nodes: list[Node]) -> set:
    """Everything inside a subprocess that is drawn shut.

    Collapsing is how a map says "read this as one step", so what is inside a
    collapsed subprocess is not merely undrawn — it is out of the picture for
    numbering, export and anything else that walks the diagram.
    """
    hidden: set = set()
    for node in nodes:
        if is_collapsed(node):
            hidden.update(child.id for child in descendants(nodes, node.id))
    return hidden


def visible(nodes: list[Node]) -> list[Node]:
    hidden = hidden_by_collapse(nodes)
    return [node for node in nodes if node.id not in hidden]


def _incoming(edges: list[Edge], ids: set) -> list[Edge]:
    """Lines arriving from outside the set."""
    return [e for e in edges if e.target_node_id in ids and e.source_node_id not in ids]


def _outgoing(edges: list[Edge], ids: set) -> list[Edge]:
    """Lines leaving for outside the set."""
    return [e for e in edges if e.source_node_id in ids and e.target_node_id not in ids]


def contiguity_refusal(
    nodes: list[Node], edges: list[Edge], selection: list
) -> Refusal | None:
    """Why this selection is not a contiguous run of work, if it is not.

    A subprocess is a piece of process you could cut out and run on its own, so
    the selection has to be one connected run with a single way in and a single
    way out. Two disconnected fragments are not one subprocess, and a fragment
    the flow enters at two points has no single starting step to hand to the
    child level.

    Returns ``None`` when the selection is fine, so the caller reads as
    ``if refusal := contiguity_refusal(...)``.
    """
    ids = set(selection)
    if len(ids) < 2:
        return Refusal("Select at least two elements to make a subprocess.")

    chosen = [n for n in nodes if n.id in ids]
    if len(chosen) != len(ids):
        return Refusal("Some of the selected elements are not on this map.")

    inside = [
        e for e in edges
        if e.source_node_id in ids and e.target_node_id in ids
    ]
    if not _connected(ids, inside):
        return Refusal(
            "Those elements are not joined up. A subprocess has to be one "
            "connected run of work."
        )

    entries = {e.target_node_id for e in _incoming(edges, ids)}
    if len(entries) > 1:
        return Refusal(
            "The flow enters that selection in more than one place, so there "
            "is no single first step."
        )

    exits = {e.source_node_id for e in _outgoing(edges, ids)}
    if len(exits) > 1:
        return Refusal(
            "The flow leaves that selection in more than one place, so there "
            "is no single last step."
        )

    return None


def _connected(ids: set, inside: list[Edge]) -> bool:
    """Whether the selection is one piece, ignoring line direction.

    Direction is ignored deliberately: a run that loops back on itself is still
    one run, and refusing it would be a rule about drawing rather than about
    process.
    """
    neighbours: dict = {node_id: set() for node_id in ids}
    for edge in inside:
        neighbours[edge.source_node_id].add(edge.target_node_id)
        neighbours[edge.target_node_id].add(edge.source_node_id)

    first = next(iter(ids))
    seen = {first}
    queue = [first]
    while queue:
        for neighbour in neighbours[queue.pop()]:
            if neighbour not in seen:
                seen.add(neighbour)
                queue.append(neighbour)

    return seen == ids


def entry_node(nodes: list[Node], edges: list[Edge], selection: list):
    """The step the flow arrives at, or the first with nothing pointing at it."""
    ids = set(selection)
    entries = {e.target_node_id for e in _incoming(edges, ids)}
    if entries:
        return entries.pop()

    inside_targets = {
        e.target_node_id for e in edges
        if e.source_node_id in ids and e.target_node_id in ids
    }
    for node in _in_order(nodes, ids):
        if node.id not in inside_targets:
            return node.id
    return next(iter(ids))


def exit_node(nodes: list[Node], edges: list[Edge], selection: list):
    """The step the flow leaves from, or the last with nothing after it."""
    ids = set(selection)
    exits = {e.source_node_id for e in _outgoing(edges, ids)}
    if exits:
        return exits.pop()

    inside_sources = {
        e.source_node_id for e in edges
        if e.source_node_id in ids and e.target_node_id in ids
    }
    for node in reversed(_in_order(nodes, ids)):
        if node.id not in inside_sources:
            return node.id
    return next(iter(ids))


def _in_order(nodes: list[Node], ids: set) -> list[Node]:
    return sorted(
        (n for n in nodes if n.id in ids),
        key=lambda n: (n.order_index, n.position_x, n.position_y),
    )


@dataclass(frozen=True)
class Rewiring:
    """What converting a selection into a subprocess does to the flow lines.

    Lines wholly inside the selection are left alone — they are the child
    process now. Lines crossing the boundary are moved onto the subprocess, so
    the parent level reads as one step where it used to read as several.
    """

    redirect_to_subprocess: list  #: edge ids whose target becomes the subprocess
    redirect_from_subprocess: list  #: edge ids whose source becomes the subprocess


def rewiring_for(edges: list[Edge], selection: list) -> Rewiring:
    ids = set(selection)
    return Rewiring(
        redirect_to_subprocess=[e.id for e in _incoming(edges, ids)],
        redirect_from_subprocess=[e.id for e in _outgoing(edges, ids)],
    )


def subprocess_label(nodes: list[Node], edges: list[Edge], selection: list) -> str:
    """A name to start with, taken from the step the run starts at.

    Better than "Subprocess": the modeller will rename it, and a name that
    already says something about the work makes that a smaller job. The entry
    step rather than the first in outline order, because that is the one the
    reader meets first and the one the subprocess is placed on.
    """
    entry = entry_node(nodes, edges, selection)
    named = next((n.label for n in nodes if n.id == entry and n.label), None)
    if named:
        return named

    ordered = _in_order(nodes, set(selection))
    return next((n.label for n in ordered if n.label), None) or "Subprocess"


def would_cycle(nodes: list[Node], node_id, target_map_id) -> bool:
    """Whether linking this node to that map would make a process call itself.

    Only the immediate case is checked here — a node linking to its own map.
    Deeper cycles are legitimate in BPMN (recursion is a real pattern) and
    refusing them would be a rule about drawing rather than about process.
    """
    node = next((n for n in nodes if n.id == node_id), None)
    return node is not None and node.map_id == target_map_id


async def make_subprocess(
    db: AsyncSession,
    process_map: ProcessMap,
    nodes: list[Node],
    edges: list[Edge],
    selection: list,
    label: str | None,
) -> Node:
    """Fold the selection into a new subprocess activity.

    The selected steps are re-parented rather than moved or copied: they keep
    their ids, their positions and everything pointing at them, because they
    are the same work — it has just acquired a level above it. Lines crossing
    the boundary move onto the subprocess so the parent level reads as one
    step; lines inside it are untouched, being the child process now.

    The map's version is bumped, since this is a structural edit and an editor
    holding the old canvas should be told rather than allowed to overwrite it.
    """
    ids = set(selection)
    chosen = [n for n in nodes if n.id in ids]
    entry = next(n for n in chosen if n.id == entry_node(nodes, edges, selection))

    subprocess = Node(
        map_id=process_map.id,
        kind=node_kinds.ACTIVITY,
        subtype=node_kinds.SUBPROCESS,
        label=label or subprocess_label(nodes, edges, selection),
        # Where the run started, so the parent level keeps the shape it had.
        position_x=entry.position_x,
        position_y=entry.position_y,
        order_index=entry.order_index,
        swimlane_id=entry.swimlane_id,
        milestone_id=entry.milestone_id,
        participant=entry.participant,
        # Nested under whatever the run was already nested under: folding work
        # into a subprocess adds a level, it does not move the work sideways.
        parent_node_id=entry.parent_node_id,
        data={},
    )
    db.add(subprocess)
    await db.flush()

    for node in chosen:
        node.parent_node_id = subprocess.id

    rewiring = rewiring_for(edges, selection)
    by_id = {edge.id: edge for edge in edges}
    for edge_id in rewiring.redirect_to_subprocess:
        by_id[edge_id].target_node_id = subprocess.id
    for edge_id in rewiring.redirect_from_subprocess:
        by_id[edge_id].source_node_id = subprocess.id

    process_map.version += 1
    await db.flush()
    await db.refresh(subprocess)
    return subprocess


def flag_lost_link(node: Node, map_name: str) -> dict:
    """The data a node should carry once the process it called is deleted.

    Written before the delete lands, because afterwards the name is gone and
    "a process that no longer exists" is far less useful to whoever finds it
    than "Credit check, which no longer exists".
    """
    return {**(node.data or {}), node_kinds.LINK_LOST: map_name}


def dangling_links(nodes: list[Node]) -> list[Node]:
    """Linked processes whose target is gone.

    A link that lost its target keeps saying something true — that this step is
    another process — so it is flagged rather than quietly turned back into an
    ordinary task. See ``node_kinds.LINK_LOST``.
    """
    return [
        node for node in nodes
        if node.linked_map_id is None and (node.data or {}).get(node_kinds.LINK_LOST)
    ]


def is_linked(node: Node) -> bool:
    return node.linked_map_id is not None
