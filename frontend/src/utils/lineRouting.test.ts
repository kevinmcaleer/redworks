import { describe, expect, it } from 'vitest';
import { boxAt, crossings, routeBetween } from './lineRouting';

const from = boxAt(50, 50, 40);
const to = boxAt(250, 50, 40);
const plain = { around: [], drawn: [] };

describe('finding a way between two shapes', () => {
  it('goes straight when it can', () => {
    expect(routeBetween(from, to, plain)).toEqual([
      [70, 50],
      [230, 50],
    ]);
  });

  it('goes round what is in the way', () => {
    const wall = boxAt(150, 50, 40);
    const way = routeBetween(from, to, { ...plain, around: [wall] });
    expect(crossings(way, wall)).toBe(0);
  });

  it('crosses words rather than a shape', () => {
    const wall = boxAt(150, 50, 40);
    const words = [boxAt(150, 0, 400, 30), boxAt(150, 100, 400, 30)];
    const way = routeBetween(from, to, { around: [wall], words, drawn: [] });
    expect(crossings(way, wall)).toBe(0);
  });

  it('goes back underneath or over, into the left of an earlier shape', () => {
    const way = routeBetween(to, from, { ...plain, turnsOff: true });
    expect(way[way.length - 1]).toEqual([30, 50]);
    expect(crossings(way, from)).toBe(0);
    expect(crossings(way, to)).toBe(0);
  });

  it('leaves the edge of a step downwards', () => {
    const below = boxAt(250, 200, 40);
    expect(routeBetween(from, below, { ...plain, fromBelow: true })).toEqual([
      [50, 70],
      [50, 200],
      [230, 200],
    ]);
  });
});
