import { describe, expect, it } from 'vitest';
import { acme } from '../test/landscapes';
import { phase, step } from '../test/outlines';
import { contextOfStep } from './stepContext';

const parent = (steps: ReturnType<typeof step>[]) => ({
  milestones: [phase('p', 'Match', steps)],
  unassigned: [],
});

const names = (found: { name: string }[]) => found.map((each) => each.name);

describe('what a map below a step inherits', () => {
  it('takes the steps either side of the one that opens it', () => {
    const context = contextOfStep(
      acme(),
      'map-1',
      parent([
        step('a', 'Check invoice'),
        step('b', '3-way match', { linked_map_id: 'below' }),
        step('c', 'Approve for payment'),
      ]),
      'below'
    )!;

    expect(context.parentName).toBe('Accounts payable');
    expect(context.stepName).toBe('3-way match');
    expect(names(context.incoming)).toEqual(['Check invoice']);
    expect(names(context.outgoing)).toEqual(['Approve for payment']);
    expect(context.incoming[0]).toMatchObject({ kind: 'step', mapId: 'map-1' });
  });

  it("carries the parent's own links through its first and last step", () => {
    const context = contextOfStep(
      acme(),
      'map-1',
      parent([step('a', 'Do it all', { linked_map_id: 'below' })]),
      'below'
    )!;

    expect(context.incoming).toEqual([
      {
        key: 'link-l1',
        kind: 'process',
        name: 'Purchase to order',
        what: 'Goods receipt',
        mapId: 'po',
      },
    ]);
    expect(names(context.outgoing)).toEqual(['Payment run']);
  });

  it('includes an exception path that leaves or comes back to the step', () => {
    const context = contextOfStep(
      acme(),
      'map-1',
      parent([
        step('a', 'Match', { linked_map_id: 'below' }),
        step('x', 'Query supplier', { data: { exception: true } }),
        step('b', 'Approve'),
      ]),
      'below'
    )!;

    expect(names(context.outgoing).sort()).toEqual(['Approve', 'Query supplier']);
  });

  it('reads a step inside another as the step it is inside', () => {
    const inner = step('in', 'Inner', { linked_map_id: 'below' });
    const context = contextOfStep(
      acme(),
      'map-1',
      parent([step('a', 'First'), step('b', 'Outer', { children: [inner] }), step('c', '')]),
      'below'
    )!;

    expect(names(context.incoming)).toEqual(['First']);
    expect(names(context.outgoing)).toEqual(['Unnamed step']);
  });

  it('has nothing to say when no step opens the map', () => {
    expect(contextOfStep(acme(), 'map-1', parent([step('a', 'A')]), 'below')).toBeNull();
  });
});
