import { describe, it, expect } from 'vitest';
import {
  crumbPath,
  drillPath,
  parseTrail,
  pushTrail,
  trailQuery,
} from './breadcrumbs';

describe('the trail through linked processes', () => {
  it('is empty when you arrived directly', () => {
    expect(parseTrail('')).toEqual([]);
    expect(parseTrail('?view=diagram')).toEqual([]);
  });

  it('reads the blueprints you came through, in order', () => {
    expect(parseTrail('?trail=a,b')).toEqual(['a', 'b']);
  });

  it('survives a round trip through the address', () => {
    expect(parseTrail(trailQuery(['a', 'b']))).toEqual(['a', 'b']);
  });

  it('is left out of the address entirely when there is none', () => {
    expect(trailQuery([])).toBe('');
  });

  it('grows by the blueprint you drilled from', () => {
    expect(pushTrail(['a'], 'b')).toEqual(['a', 'b']);
  });

  it('truncates rather than repeating when a process calls back into one', () => {
    /** A → B → A should leave you one step from A, not two. */
    expect(pushTrail(['a', 'b'], 'a')).toEqual(['a']);
  });

  it('sends a crumb to that blueprint with only the trail above it', () => {
    expect(crumbPath(['a', 'b'], 0, 'diagram')).toBe('/maps/a/diagram');
    expect(crumbPath(['a', 'b'], 1, 'diagram')).toBe('/maps/b/diagram?trail=a');
  });

  it('drills down carrying where you came from', () => {
    expect(drillPath([], 'parent', 'child', 'diagram')).toBe(
      '/maps/child/diagram?trail=parent'
    );
  });

  it('lets the same child be reached from either parent', () => {
    /** Which is the point of linking rather than nesting. */
    const fromOne = drillPath([], 'order-to-cash', 'credit', 'diagram');
    const fromOther = drillPath([], 'onboarding', 'credit', 'diagram');

    expect(fromOne).not.toBe(fromOther);
    expect(parseTrail(fromOne.split('?')[1] ? `?${fromOne.split('?')[1]}` : '')).toEqual([
      'order-to-cash',
    ]);
    expect(
      parseTrail(fromOther.split('?')[1] ? `?${fromOther.split('?')[1]}` : '')
    ).toEqual(['onboarding']);
  });
});
