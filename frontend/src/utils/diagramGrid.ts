import type { Edge, Node } from '@xyflow/react';
import type { GridGeometry, Milestone, Swimlane } from '../services/api';

/**
 * Where things may go on the generated diagram, and where they may not.
 *
 * A generated diagram is worth having because it never turns into spaghetti,
 * and that only holds if the editor refuses arbitrary placement. Two moves are
 * allowed, and they mean different things:
 *
 * - **Into another lane** — "someone else does this". It rewrites the
 *   activity's Participant, which is the property the lane was derived from.
 * - **Stacked onto a directly-connected neighbour** — "these two happen at the
 *   same point in the flow". Only directly connected, because stacking things
 *   with nothing between them would be claiming an ordering that does not
 *   exist.
 *
 * Anything else snaps back. The geometry comes from the server with the canvas
 * rather than being restated here, so the editor cannot drift from the layout
 * it is snapping to.
 */

export const DEFAULT_GRID: GridGeometry = {
  column_width: 260,
  lane_height: 180,
  node_width: 160,
  node_height: 60,
  stack_spacing: 80,
  event_size: 40,
};

/** Which lane band a y coordinate falls in, clamped to the lanes that exist. */
export function laneIndexAt(y: number, laneCount: number, grid: GridGeometry): number {
  if (laneCount === 0) return -1;
  const index = Math.floor((y + grid.node_height / 2) / grid.lane_height);
  return Math.min(Math.max(index, 0), laneCount - 1);
}

/** The y a node sits at when it is the first thing in a lane. */
export function laneTop(laneIndex: number, grid: GridGeometry): number {
  return laneIndex * grid.lane_height + (grid.lane_height - grid.node_height) / 2;
}

/** The x of a milestone column's content area. Column 0 holds the start event. */
export function columnX(columnIndex: number, grid: GridGeometry): number {
  return columnIndex * grid.column_width + (grid.column_width - grid.node_width) / 2;
}

/** Which column an x falls in, before any clamping. */
function rawColumnAt(x: number, grid: GridGeometry): number {
  return Math.round((x - (grid.column_width - grid.node_width) / 2) / grid.column_width);
}

/**
 * The rightmost column the milestones alone provide.
 *
 * `gridBands` numbers the milestone columns 1..N; column 0 holds the start
 * event and one trailing column holds the end — the same N + 2 columns
 * `laneWidth` draws a lane across.
 */
export function lastColumnIndex(milestoneCount: number): number {
  return milestoneCount + 1;
}

/**
 * The diagram's right-hand edge.
 *
 * Milestones normally decide it, but not always: a map can hold activities
 * further right than the milestones reach — placement was unbounded before
 * this, and a map with no milestones at all is perfectly ordinary. Taking the
 * milestone edge alone would fold that work into the first column or two and
 * then save the result, which is worse than the sprawl it set out to fix.
 *
 * So the edge is whichever is further: the milestones, or the work. The grid
 * still bounds everything — it just admits that content it already holds is
 * part of the diagram's extent.
 */
export function gridLastColumn(
  milestoneCount: number,
  positions: { x: number }[],
  grid: GridGeometry
): number {
  const occupied = positions.reduce(
    (furthest, at) => Math.max(furthest, rawColumnAt(at.x, grid)),
    0
  );
  return Math.max(lastColumnIndex(milestoneCount), occupied);
}

/**
 * Which column an x coordinate is nearest, clamped to the grid.
 *
 * Bounded at both ends, like `laneIndexAt`. Without the upper bound an
 * activity could be dragged into column 40 and land on bare canvas past the
 * end of the lane band — and the grid is supposed to *be* the diagram's
 * extent, with nothing beyond it.
 */
export function columnIndexAt(
  x: number,
  grid: GridGeometry,
  lastColumn: number
): number {
  return Math.min(Math.max(rawColumnAt(x, grid), 0), lastColumn);
}

/**
 * Pull an element back inside the grid.
 *
 * Bounding a drop does nothing for what is already out of bounds: activities
 * saved before the bound existed, and — the case that will keep happening —
 * anything left stranded when the milestone it sat in was deleted and the grid
 * narrowed underneath it. A node outside the grid is invisible once the
 * viewport is bounded too, so it has to be brought back rather than left where
 * only a wide pan would find it.
 *
 * Snapping to the cell rather than merely clipping keeps it aligned with
 * everything else, which is what the drop rules would have done anyway.
 */
export function clampToGrid(
  position: { x: number; y: number },
  laneCount: number,
  lastColumn: number,
  grid: GridGeometry
): { x: number; y: number } {
  if (laneCount === 0) return position;

  // Only what is actually outside is moved. Snapping everything to its column
  // and lane would re-align diagrams that were merely a little off the grid —
  // shifting them by up to half a column and saving the result, which is a
  // much bigger change than rescuing a stray.
  const column = rawColumnAt(position.x, grid);
  const floor = laneCount * grid.lane_height;

  return {
    x:
      column < 0
        ? columnX(0, grid)
        : column > lastColumn
          ? columnX(lastColumn, grid)
          : position.x,
    // Stacked activities sit below their lane's first row, so any y inside the
    // lanes is left alone; clamping to laneTop would collapse a stack.
    y:
      position.y < 0
        ? laneTop(0, grid)
        : position.y >= floor
          ? laneTop(laneCount - 1, grid)
          : position.y,
  };
}

export interface DropTarget {
  /** Where the node will land if the drop is accepted. */
  position: { x: number; y: number };
  laneIndex: number;
  /** Set when the drop stacks onto a neighbour — the bar is drawn above it. */
  stackOn?: string;
  /** Why a drop is refused, for the editor to say out loud. */
  rejected?: string;
}

function directlyConnected(edges: Edge[], a: string, b: string): boolean {
  return edges.some(
    (edge) =>
      (edge.source === a && edge.target === b) || (edge.source === b && edge.target === a)
  );
}

/**
 * What would happen if the dragged node were dropped here.
 *
 * Returns the landing position for a legal move, or a reason for an illegal
 * one. The editor calls this on every drag frame to draw the indicator and
 * again on drop to decide, so the preview and the outcome cannot disagree.
 */
export function resolveDrop(
  dragged: Node,
  at: { x: number; y: number },
  others: Node[],
  edges: Edge[],
  laneCount: number,
  grid: GridGeometry,
  milestoneCount: number
): DropTarget {
  // Measured from the *other* elements, never the dragged one. React Flow
  // moves a node as you drag it, so including it would let the grid grow
  // under the cursor and the bound would never bite.
  const lastColumn = gridLastColumn(
    milestoneCount,
    others.filter((node) => node.id !== dragged.id).map((node) => node.position),
    grid
  );
  const laneIndex = laneIndexAt(at.y, laneCount, grid);
  if (laneIndex < 0) {
    return {
      position: { x: dragged.position.x, y: dragged.position.y },
      laneIndex,
      rejected: 'There are no lanes to drop into yet.',
    };
  }

  const column = columnIndexAt(at.x, grid, lastColumn);
  const snapped = { x: columnX(column, grid), y: laneTop(laneIndex, grid) };

  // Anything already in the cell this drop lands in.
  const occupants = others.filter(
    (node) =>
      node.id !== dragged.id &&
      columnIndexAt(node.position.x, grid, lastColumn) === column &&
      laneIndexAt(node.position.y, laneCount, grid) === laneIndex
  );

  if (occupants.length === 0) {
    return { position: snapped, laneIndex };
  }

  // Stacking is only meaningful onto something this node is joined to.
  const neighbour = occupants.find((node) => directlyConnected(edges, dragged.id, node.id));
  if (!neighbour) {
    return {
      position: { x: dragged.position.x, y: dragged.position.y },
      laneIndex,
      rejected:
        'Activities can only be stacked on one they are directly connected to.',
    };
  }

  const below = occupants
    .map((node) => node.position.y)
    .reduce((lowest, y) => Math.max(lowest, y), laneTop(laneIndex, grid));

  return {
    position: { x: columnX(column, grid), y: below + grid.stack_spacing },
    laneIndex,
    stackOn: neighbour.id,
  };
}

/** The horizontal bar shown while a stacking drop is being considered. */
export interface PositioningBar {
  x: number;
  y: number;
  width: number;
}

export function positioningBar(
  target: DropTarget,
  grid: GridGeometry
): PositioningBar | null {
  if (target.rejected || !target.stackOn) return null;
  return {
    x: target.position.x,
    y: target.position.y - grid.stack_spacing / 4,
    width: grid.node_width,
  };
}

// ------------------------------------------------------- the grid's frame

export interface GridBand {
  id: string;
  label: string;
  index: number;
}

/**
 * The lane rows and milestone columns the diagram is drawn on.
 *
 * Milestones become columns offset by one, because column 0 is where the start
 * event lives — it belongs to the process rather than to any stage of it.
 */
export function gridBands(
  lanes: Swimlane[],
  milestones: Milestone[]
): { rows: GridBand[]; columns: GridBand[] } {
  return {
    rows: [...lanes]
      .sort((a, b) => a.order_index - b.order_index)
      .map((lane, index) => ({ id: lane.id, label: lane.name, index })),
    columns: [...milestones]
      .sort((a, b) => a.order_index - b.order_index)
      .map((milestone, index) => ({
        id: milestone.id,
        label: milestone.name,
        index: index + 1,
      })),
  };
}
