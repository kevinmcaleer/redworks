"""Putting single steps into lanes without laying the whole diagram out again.

A lane *is* a participant, so a step whose participant changes changes lane.
Everything else keeps the place it was given: other steps move only when a lane
band grows or shrinks around them.
"""
import uuid
from collections.abc import Iterable
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Milestone, Node, Swimlane
from app.services import layout


@dataclass
class Grid:
    """What decides where things sit on one map."""

    map_id: uuid.UUID
    nodes: list[Node]
    milestones: list[Milestone]
    lanes: list[Swimlane]

    def lane_height(self) -> float:
        return layout.lane_height_for(self.nodes, self.milestones, self.lanes)


async def load_grid(db: AsyncSession, map_id: uuid.UUID) -> Grid:
    async def rows(model) -> list:
        return list(await db.scalars(select(model).where(model.map_id == map_id)))

    return Grid(map_id, await rows(Node), await rows(Milestone), await rows(Swimlane))


def in_order(milestones: list[Milestone]) -> list[Milestone]:
    return sorted(milestones, key=lambda m: (m.order_index, m.created_at, m.id))


async def lane_for(db: AsyncSession, grid: Grid, participant: str) -> Swimlane:
    """The lane of that name, created at the bottom if nobody has used it yet."""
    for lane in grid.lanes:
        if (lane.name or "").strip() == participant:
            return lane

    lane = Swimlane(
        map_id=grid.map_id,
        name=participant,
        order_index=max((l.order_index for l in grid.lanes), default=-1) + 1,
    )
    db.add(lane)
    await db.flush()
    # The display order ties on created_at, which only the database fills.
    await db.refresh(lane)
    grid.lanes.append(lane)
    return lane


def settle(
    grid: Grid,
    steps: Iterable[Node],
    height_before: float,
    *,
    set_column: bool = False,
) -> None:
    """Give these steps a free row in their lanes, moving nothing else sideways.

    ``height_before`` is the band height the stored positions were drawn for.
    A pinned step stays put, as it does under auto-layout.
    """
    placing = [step for step in steps if not step.pinned]
    height = grid.lane_height()
    waiting = {step.id for step in placing}
    layout.resize_lanes(
        [n for n in grid.nodes if n.id not in waiting], height_before, height
    )

    # A band that shrank may no longer hold its lowest row.
    placing += [
        n
        for n in grid.nodes
        if n.id not in waiting and layout.overflows_lane(n, grid.lanes, height)
    ]
    waiting = {step.id for step in placing}

    for step in placing:
        if set_column:
            step.position_x = layout.column_x_for(step, grid.milestones)
        step.position_y = layout.free_row_y(
            step,
            [n for n in grid.nodes if n.id not in waiting],
            grid.lanes,
            height,
        )
        step.width, step.height = layout.NODE_WIDTH, layout.NODE_HEIGHT
        waiting.discard(step.id)
