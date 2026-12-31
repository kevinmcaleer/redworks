"""Keeping the diagram's lines whole as steps come and go in the outline.

Three small edits, each of which leaves every line it does not concern exactly
as it was: a new step joins the flow beside its neighbours, a removed step has
the gap behind it closed, and a step that changes level does one then the other.
"""
import uuid
from collections.abc import Iterable

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Edge, Node, node_kinds

#: What generation and the outline write. Anything else was drawn or imported.
GENERATED = "flow"
#: The "no" way out of a decision, drawn from ``node_kinds.NO_TO``. Beside the
#: flow rather than part of it: the reading order runs through the "yes".
BRANCH = "branch"

_GENERATED_EVENTS = (node_kinds.START_NORMAL, node_kinds.END_NORMAL)


def is_hand_made(nodes: Iterable[Node], edges: Iterable[Edge]) -> bool:
    """Whether the flow says something the outline cannot.

    A decision, an intermediate event, a labelled path or a line somebody drew
    are all lost if the flow is rebuilt from the outline's reading order.
    """
    main_flow = [edge for edge in edges if edge.edge_type != BRANCH]
    for node in nodes:
        if node.kind == node_kinds.GATEWAY:
            return True
        if (
            node.kind == node_kinds.EVENT
            and node.subtype not in _GENERATED_EVENTS
            and node.attached_to_node_id is None
        ):
            return True
    return any(edge.edge_type != GENERATED or edge.label for edge in main_flow)


class Flow:
    """The lines of one map, edited in memory and written by the session."""

    def __init__(self, db: AsyncSession, map_id: uuid.UUID, edges: list[Edge]):
        self.db = db
        self.map_id = map_id
        self.edges = edges

    @classmethod
    async def load(cls, db: AsyncSession, map_id: uuid.UUID) -> "Flow":
        rows = await db.scalars(
            select(Edge).where(Edge.map_id == map_id, Edge.edge_type != BRANCH)
        )
        return cls(db, map_id, list(rows))

    def leaving(self, node_id: uuid.UUID) -> list[Edge]:
        return [e for e in self.edges if e.source_node_id == node_id]

    def entering(self, node_id: uuid.UUID) -> list[Edge]:
        return [e for e in self.edges if e.target_node_id == node_id]

    def touches(self, node_id: uuid.UUID) -> bool:
        return bool(self.leaving(node_id) or self.entering(node_id))

    def _connect(
        self,
        source: uuid.UUID,
        target: uuid.UUID,
        *,
        edge_type: str = GENERATED,
        target_handle: str | None = None,
    ) -> None:
        edge = Edge(
            id=uuid.uuid4(),
            map_id=self.map_id,
            source_node_id=source,
            target_node_id=target,
            edge_type=edge_type,
            target_handle=target_handle,
        )
        self.db.add(edge)
        self.edges.append(edge)

    async def _remove(self, edge: Edge) -> None:
        self.edges.remove(edge)
        await self.db.delete(edge)

    def _split(self, edge: Edge, node_id: uuid.UUID) -> None:
        """Put a step in the middle of a line.

        The first half keeps the label and the end it leaves from, so a "Yes"
        path is still the "Yes" path with one more step along it.
        """
        self._connect(
            node_id,
            edge.target_node_id,
            edge_type=edge.edge_type,
            target_handle=edge.target_handle,
        )
        edge.target_node_id = node_id
        edge.target_handle = None
        edge.waypoints = []

    def join(
        self,
        node_id: uuid.UUID,
        before: uuid.UUID | None,
        after: uuid.UUID | None,
    ) -> None:
        """Bring an unconnected step into the flow between its neighbours.

        Only a neighbour with a single way through says where the step goes.
        Where the flow branches on both sides the step is left unconnected:
        choosing a branch would be a guess.
        """
        leaving = self.leaving(before) if before else []
        entering = self.entering(after) if after else []

        if len(leaving) == 1:
            self._split(leaving[0], node_id)
        elif len(entering) == 1:
            self._split(entering[0], node_id)
        else:
            if before and not leaving:
                self._connect(before, node_id)
            if after and not entering:
                self._connect(node_id, after)

    async def take_out(self, node_id: uuid.UUID) -> bool:
        """Lift a step out of the flow and close the gap behind it.

        Refused, with nothing changed, where paths meet or part at the step:
        there is no one line that would replace it.
        """
        entering, leaving = self.entering(node_id), self.leaving(node_id)
        if len(entering) > 1 or len(leaving) > 1:
            return False

        if entering and leaving:
            source = entering[0].source_node_id
            target = leaving[0].target_node_id
            already_joined = any(e.target_node_id == target for e in self.leaving(source))
            if source != target and not already_joined:
                entering[0].target_node_id = target
                entering[0].target_handle = leaving[0].target_handle
                entering[0].waypoints = []
                entering = []

        for edge in {*entering, *leaving}:
            await self._remove(edge)
        return True


def join_new_steps(
    flow: Flow, siblings: list[list[Node]], start: Node | None, new: set[uuid.UUID]
) -> None:
    """Join each new step beside its neighbours, in the order they read.

    ``siblings`` is one list per level, top level first; the first top-level
    step follows the start event.
    """
    for level, steps in enumerate(siblings):
        for index, step in enumerate(steps):
            if step.id not in new or flow.touches(step.id):
                continue
            before = steps[index - 1].id if index else None
            if before is None and level == 0 and start is not None:
                before = start.id
            after = steps[index + 1].id if index + 1 < len(steps) else None
            flow.join(step.id, before, after)


async def draw_branches(
    db: AsyncSession, map_id: uuid.UUID, steps: Iterable[Node]
) -> None:
    """Make the "no" lines match what each decision says."""
    await db.execute(
        delete(Edge).where(Edge.map_id == map_id, Edge.edge_type == BRANCH)
    )
    by_id = {str(step.id): step for step in steps}
    for step in by_id.values():
        target = by_id.get((step.data or {}).get(node_kinds.NO_TO))
        if target is not None:
            db.add(
                Edge(
                    id=uuid.uuid4(),
                    map_id=map_id,
                    source_node_id=step.id,
                    target_node_id=target.id,
                    edge_type=BRANCH,
                    label="No",
                )
            )
    await db.flush()
