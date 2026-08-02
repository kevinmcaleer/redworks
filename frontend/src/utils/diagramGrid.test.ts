import { describe, it, expect } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import {
  columnIndexAt,
  columnX,
  DEFAULT_GRID,
  gridBands,
  laneIndexAt,
  laneTop,
  positioningBar,
  resolveDrop,
} from './diagramGrid';
import type { Milestone, Swimlane } from '../services/api';

const GRID = DEFAULT_GRID;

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
      expect(columnIndexAt(columnX(column, GRID), GRID)).toBe(column);
    }
  });
});

describe('what a drop is allowed to mean', () => {
  it('accepts a move into an empty cell and snaps it to the grid', () => {
    const dragged = node('a', 0, 0);
    const target = resolveDrop(dragged, { x: 700, y: 200 }, [], [], 3, GRID);

    expect(target.rejected).toBeUndefined();
    expect(target.position).toEqual({
      x: columnX(columnIndexAt(700, GRID), GRID),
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
      GRID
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
      GRID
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
      GRID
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
      GRID
    );

    expect(target.position).toEqual({ x: 123, y: 456 });
  });

  it('refuses any drop when there are no lanes', () => {
    const target = resolveDrop(node('a', 5, 5), { x: 0, y: 0 }, [], [], 0, GRID);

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
      GRID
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
      GRID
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
