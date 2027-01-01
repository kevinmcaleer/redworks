"""Carrying an outline edit across to a diagram that already exists.

The outline and the diagram share their steps, so an outline save has always
changed the diagram. What it did not do was finish the job: a new step arrived
with no line to it, in whatever lane it happened to cover. This finishes it, and
touches only the steps the save changed.
"""
import uuid
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Node, ProcessMap, node_kinds
from app.services import generation, lanes, paths
from app.services.flow import Flow, draw_branches, join_new_steps


@dataclass(frozen=True)
class _Before:
    parent_id: uuid.UUID | None
    milestone_id: uuid.UUID | None
    participant: str
    exception: bool


def _event(grid: lanes.Grid, subtype: str) -> Node | None:
    return next((n for n in grid.nodes if n.subtype == subtype), None)


class OutlineSync:
    """One save: ``start`` before anything is written, then the two halves."""

    def __init__(self, db: AsyncSession, map_id: uuid.UUID, grid: lanes.Grid):
        self.db = db
        self.map_id = map_id
        self.height_before = grid.lane_height()
        self.before = {
            node.id: _Before(
                node.parent_node_id,
                node.milestone_id,
                generation.participant_of(node),
                paths.is_exception(node),
            )
            for node in grid.nodes
            if node.kind == node_kinds.ACTIVITY
        }

    @classmethod
    async def start(
        cls, db: AsyncSession, process_map: ProcessMap
    ) -> "OutlineSync | None":
        """None when there is no diagram yet, so there is nothing to keep up."""
        flow = await Flow.load(db, process_map.id)
        if process_map.diagram_generated_at is None and not flow.edges:
            return None
        return cls(db, process_map.id, await lanes.load_grid(db, process_map.id))

    async def close_gaps(self, dropped: list[uuid.UUID]) -> None:
        """Before the dropped steps go, join up what was either side of them."""
        flow = await Flow.load(self.db, self.map_id)
        for node_id in dropped:
            await flow.take_out(node_id)
        await self.db.flush()

    async def bring_in(self) -> None:
        """Connect and place the steps this save added or moved."""
        grid = await lanes.load_grid(self.db, self.map_id)
        steps = [n for n in grid.nodes if n.kind == node_kinds.ACTIVITY]
        ordered = generation.flow_order(steps, lanes.in_order(grid.milestones))

        generation.promote_parents(ordered)
        await self._connect(grid, ordered)
        await self._place(grid, ordered)
        await draw_branches(
            self.db,
            self.map_id,
            ordered,
            _event(grid, node_kinds.START_NORMAL),
            _event(grid, node_kinds.END_NORMAL),
        )

    async def _connect(self, grid: lanes.Grid, ordered: list[Node]) -> None:
        flow = await Flow.load(self.db, self.map_id)
        joining = {n.id for n in ordered if n.id not in self.before}
        for node in ordered:
            known = self.before.get(node.id)
            if known and (known.parent_id, known.exception) != (
                node.parent_node_id,
                paths.is_exception(node),
            ):
                if await flow.take_out(node.id):
                    joining.add(node.id)

        join_new_steps(
            flow,
            [paths.main_flow(ordered), *generation.nested_chains(ordered)],
            _event(grid, node_kinds.START_NORMAL),
            joining,
        )

    async def _place(self, grid: lanes.Grid, ordered: list[Node]) -> None:
        moving = []
        for node in ordered:
            participant = generation.participant_of(node)
            known = self.before.get(node.id)
            if (
                known is None
                or known.participant != participant
                or known.milestone_id != node.milestone_id
            ):
                node.swimlane_id = (await lanes.lane_for(self.db, grid, participant)).id
                moving.append(node)
        lanes.settle(grid, moving, self.height_before, set_column=True)
