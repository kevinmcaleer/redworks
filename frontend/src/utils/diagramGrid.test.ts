import { describe, it, expect } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import {
  clampToGrid,
  columnIndexAt,
  columnX,
  DEFAULT_GRID,
  gridBands,
  gridLastColumn,
  laneIndexAt,
  lastColumnIndex,
  laneTop,
  positioningBar,
  resolveDrop,
} from './diagramGrid';
import type { Milestone, Swimlane } from '../services/api';

const GRID = DEFAULT_GRID;

// Enough milestones that the existing drop cases sit well inside the grid;
// the clamp itself is exercised separately below.
const MILESTONES = 8;

function node(id: string, x: number, y: number): Node {
  return { id, position: { x, y }, data: {} };
}

function edge(source: string, target: string): Edge {
  return { id: `${source}-${target}`, source, target };
}

const stamps = { created_at: '2026-08-02T00:00:00Z', updated_at: '2026-08-02T00:00:00Z' };

describe('finding the cell under a point', () => {
  it('maps a y to its lane', () => {
    expect(laneIndexAt(laneTop(0, GRID), 3, GRID)).toBe(0);
    expect(laneIndexAt(laneTop(2, GRID), 3, GRID)).toBe(2);
  });

  it('clamps to the lanes that exist rather than inventing one', () => {
    expect(laneIndexAt(99999, 2, GRID)).toBe(1);
    expect(laneIndexAt(-500, 2, GRID)).toBe(0);
  });

  it('reports no lane when there are none', () => {
    expect(laneIndexAt(0, 0, GRID)).toBe(-1);
  });

  it('maps an x back to the column it came from', () => {
    for (const column of [0, 1, 5]) {
      expect(columnIndexAt(columnX(column, GRID), GRID, lastColumnIndex(MILESTONES))).toBe(column);
    }
  });

  it('clamps to the columns that exist, at both ends', () => {
    // The mirror of the lane clamp above. Milestone columns are numbered
    // 1..N with a start column before and an end column after, so N + 1 is
    // the edge of the diagram.
    expect(lastColumnIndex(4)).toBe(5);
    expect(columnIndexAt(99999, GRID, 5)).toBe(5);
    expect(columnIndexAt(-9999, GRID, 5)).toBe(0);
  });

  it('leaves a column inside the grid alone', () => {
    expect(columnIndexAt(columnX(3, GRID), GRID, 5)).toBe(3);
  });
});

describe('where the diagram ends', () => {
  const at = (x: number) => ({ x });

  it('is the milestone columns when the work fits inside them', () => {
    expect(gridLastColumn(4, [at(columnX(2, GRID))], GRID)).toBe(lastColumnIndex(4));
  });

  it('is the work when it reaches further than the milestones', () => {
    /**
     * Placement was unbounded before this, and a map with no milestones at all
     * is perfectly ordinary. Taking the milestone edge alone would fold that
     * work into the first column or two and then save the result.
     */
    expect(gridLastColumn(0, [at(columnX(1, GRID)), at(columnX(6, GRID))], GRID)).toBe(6);
  });

  it('never ends left of the start column, whatever it is given', () => {
    expect(gridLastColumn(0, [], GRID)).toBe(1);
    expect(gridLastColumn(0, [at(-9999)], GRID)).toBe(1);
  });
});

/**
 * The lanes and columns are the diagram's extent, not objects on an endless
 * plane. Anything already outside has to come back, because a bounded viewport
 * cannot reach it and the element would simply look lost.
 */
describe('bringing a stray element back into the grid', () => {
  it('pulls one dragged past the last column back to the edge', () => {
    const stranded = { x: columnX(40, GRID), y: laneTop(0, GRID) };

    const back = clampToGrid(stranded, 3, 5, GRID);

    expect(back.x).toBe(columnX(lastColumnIndex(4), GRID));
    expect(back.y).toBe(laneTop(0, GRID));
  });

  it('pulls one below the last lane back into it', () => {
    const back = clampToGrid({ x: columnX(1, GRID), y: 99999 }, 3, 5, GRID);

    expect(back.y).toBe(laneTop(2, GRID));
  });

  it('pulls one above the first lane down into it', () => {
    const back = clampToGrid({ x: columnX(1, GRID), y: -9999 }, 3, 5, GRID);

    expect(back.y).toBe(laneTop(0, GRID));
  });

  it('leaves something already in the grid exactly where it is', () => {
    const settled = { x: columnX(2, GRID), y: laneTop(1, GRID) };

    expect(clampToGrid(settled, 3, 5, GRID)).toEqual(settled);
  });

  it('keeps a stacked activity at its own height rather than collapsing the stack', () => {
    // Stacked elements sit below their lane's first row. Snapping every node
    // to laneTop would pile a whole stack into one position.
    const stacked = { x: columnX(2, GRID), y: laneTop(1, GRID) + GRID.stack_spacing };

    expect(clampToGrid(stacked, 3, 5, GRID)).toEqual(stacked);
  });

  it('does nothing when there are no lanes to come back to', () => {
    const anywhere = { x: 9999, y: 9999 };

    expect(clampToGrid(anywhere, 0, 5, GRID)).toEqual(anywhere);
  });

  it('rescues what a deleted milestone stranded', () => {
    // The grid narrows when a milestone goes; whatever sat in that column is
    // suddenly outside it.
    const inLastColumn = { x: columnX(lastColumnIndex(4), GRID), y: laneTop(0, GRID) };

    const afterDeletion = clampToGrid(inLastColumn, 3, lastColumnIndex(2), GRID);

    expect(afterDeletion.x).toBe(columnX(lastColumnIndex(2), GRID));
  });
});

describe('what a drop is allowed to mean', () => {
  it('accepts a move into an empty cell and snaps it to the grid', () => {
    const dragged = node('a', 0, 0);
    const target = resolveDrop(dragged, { x: 700, y: 200 }, [], [], 3, GRID, MILESTONES);

    expect(target.rejected).toBeUndefined();
    expect(target.position).toEqual({
      x: columnX(columnIndexAt(700, GRID, lastColumnIndex(MILESTONES)), GRID),
      y: laneTop(target.laneIndex, GRID),
    });
  });

  it('accepts stacking onto a directly connected neighbour', () => {
    const dragged = node('a', 0, 0);
    const sitting = node('b', columnX(1, GRID), laneTop(0, GRID));

    const target = resolveDrop(
      dragged,
      { x: columnX(1, GRID), y: laneTop(0, GRID) },
      [sitting],
      [edge('a', 'b')],
      2,
      GRID,
      MILESTONES
    );

    expect(target.rejected).toBeUndefined();
    expect(target.stackOn).toBe('b');
    expect(target.position.y).toBe(laneTop(0, GRID) + GRID.stack_spacing);
  });

  it('accepts stacking regardless of which way the connection runs', () => {
    const dragged = node('a', 0, 0);
    const sitting = node('b', columnX(1, GRID), laneTop(0, GRID));

    const target = resolveDrop(
      dragged,
      { x: columnX(1, GRID), y: laneTop(0, GRID) },
      [sitting],
      [edge('b', 'a')],
      2,
      GRID,
      MILESTONES
    );

    expect(target.stackOn).toBe('b');
  });

  it('refuses to stack on something it is not connected to', () => {
    /** Stacking unrelated things claims an ordering that does not exist. */
    const dragged = node('a', 0, 0);
    const stranger = node('c', columnX(1, GRID), laneTop(0, GRID));

    const target = resolveDrop(
      dragged,
      { x: columnX(1, GRID), y: laneTop(0, GRID) },
      [stranger],
      [edge('a', 'b')],
      2,
      GRID,
      MILESTONES
    );

    expect(target.rejected).toMatch(/directly connected/i);
  });

  it('leaves a refused node exactly where it was', () => {
    const dragged = node('a', 123, 456);
    const stranger = node('c', columnX(1, GRID), laneTop(0, GRID));

    const target = resolveDrop(
      dragged,
      { x: columnX(1, GRID), y: laneTop(0, GRID) },
      [stranger],
      [],
      2,
      GRID,
      MILESTONES
    );

    expect(target.position).toEqual({ x: 123, y: 456 });
  });

  it('refuses any drop when there are no lanes', () => {
    const target = resolveDrop(node('a', 5, 5), { x: 0, y: 0 }, [], [], 0, GRID, MILESTONES);

    expect(target.rejected).toMatch(/no lanes/i);
  });

  it('stacks below whatever is already stacked, not on top of it', () => {
    const dragged = node('a', 0, 0);
    const first = node('b', columnX(1, GRID), laneTop(0, GRID));
    const second = node('c', columnX(1, GRID), laneTop(0, GRID) + GRID.stack_spacing);

    const target = resolveDrop(
      dragged,
      { x: columnX(1, GRID), y: laneTop(0, GRID) },
      [first, second],
      [edge('a', 'b')],
      2,
      GRID,
      MILESTONES
    );

    expect(target.position.y).toBe(laneTop(0, GRID) + 2 * GRID.stack_spacing);
  });

  it('ignores the dragged node when looking at what occupies the cell', () => {
    const dragged = node('a', columnX(1, GRID), laneTop(0, GRID));

    const target = resolveDrop(
      dragged,
      { x: columnX(1, GRID), y: laneTop(0, GRID) },
      [dragged],
      [],
      2,
      GRID,
      MILESTONES
    );

    expect(target.rejected).toBeUndefined();
  });
});

describe('the positioning bar', () => {
  it('appears only for a stacking drop', () => {
    const stacking = { position: { x: 10, y: 100 }, laneIndex: 0, stackOn: 'b' };

    expect(positioningBar(stacking, GRID)).toEqual({
      x: 10,
      y: 100 - GRID.stack_spacing / 4,
      width: GRID.node_width,
    });
  });

  it('does not appear for a plain move', () => {
    expect(positioningBar({ position: { x: 0, y: 0 }, laneIndex: 0 }, GRID)).toBeNull();
  });

  it('does not appear for a refused drop', () => {
    const refused = { position: { x: 0, y: 0 }, laneIndex: 0, stackOn: 'b', rejected: 'no' };

    expect(positioningBar(refused, GRID)).toBeNull();
  });
});

describe('the grid frame', () => {
  const lane = (id: string, name: string, order_index: number): Swimlane => ({
    id,
    map_id: 'm',
    name,
    role: null,
    color: null,
    order_index,
    ...stamps,
  });
  const stage = (id: string, name: string, order_index: number): Milestone => ({
    id,
    map_id: 'm',
    name,
    color: null,
    order_index,
    ...stamps,
  });

  it('orders rows and columns by their stated order, not their arrival', () => {
    const bands = gridBands(
      [lane('l2', 'Finance', 1), lane('l1', 'Ops', 0)],
      [stage('m2', 'Fulfil', 1), stage('m1', 'Capture', 0)]
    );

    expect(bands.rows.map((r) => r.label)).toEqual(['Ops', 'Finance']);
    expect(bands.columns.map((c) => c.label)).toEqual(['Capture', 'Fulfil']);
  });

  it('offsets milestone columns past the start event', () => {
    /** Column 0 belongs to the process, not to any stage of it. */
    const bands = gridBands([], [stage('m1', 'Capture', 0)]);

    expect(bands.columns[0].index).toBe(1);
  });
});
