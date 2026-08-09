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

/** Which column an x coordinate is nearest. */
export function columnIndexAt(x: number, grid: GridGeometry): number {
  return Math.max(0, Math.round((x - (grid.column_width - grid.node_width) / 2) / grid.column_width));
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
  grid: GridGeometry
): DropTarget {
  const laneIndex = laneIndexAt(at.y, laneCount, grid);
  if (laneIndex < 0) {
    return {
      position: { x: dragged.position.x, y: dragged.position.y },
      laneIndex,
      rejected: 'There are no lanes to drop into yet.',
    };
  }

  const column = columnIndexAt(at.x, grid);
  const snapped = { x: columnX(column, grid), y: laneTop(laneIndex, grid) };

  // Anything already in the cell this drop lands in.
  const occupants = others.filter(
    (node) =>
      node.id !== dragged.id &&
      columnIndexAt(node.position.x, grid) === column &&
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
