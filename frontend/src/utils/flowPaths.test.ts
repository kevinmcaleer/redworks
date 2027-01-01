import { describe, expect, it } from 'vitest';
import type { DiscoveryActivity } from '../services/api';
import { phase, step } from '../test/outlines';
import { phasesOf } from './capture';
import { followedByException, nextHappyStep, routesThrough } from './flowPaths';

const off = (id: string, data = {}, label = id) =>
  step(id, label, { data: { exception: true, ...data } });
const asks = (id: string, data = {}) => step(id, `${id}?`, { data });

const entriesOf = (steps: DiscoveryActivity[]) =>
  phasesOf({ milestones: [phase('p', 'Plan', steps)], unassigned: [] })[0].steps;

/** Every route as "from>to", with its kind when not happy and its label. */
function routes(...steps: DiscoveryActivity[]): string[] {
  const entries = entriesOf(steps);
  const drawnAs = new Map(entries.map(({ id }) => [id, id]));
  return routesThrough(entries, drawnAs).map(({ from, to, kind, label }) =>
    [
      `${from ?? 'start'}>${to ?? 'end'}`,
      kind === 'happy' ? '' : ` ${kind}`,
      label ? ` ${label}` : '',
    ].join('')
  );
}

describe('the routes through a process', () => {
  it('runs through the steps in order', () => {
    expect(routes(step('a', 'a'), step('b', 'b'))).toEqual(['start>a', 'a>b', 'b>end']);
  });

  it('passes over an exception, which leaves above it and returns below', () => {
    expect(routes(step('match', 'm'), off('fix'), step('approve', 'a'))).toEqual([
      'start>match',
      'match>approve',
      'approve>end',
      'match>fix exception',
      'fix>approve exception',
    ]);
  });

  it('keeps exceptions listed together on one path', () => {
    expect(routes(step('a', 'a'), off('x'), off('y'))).toEqual([
      'start>a',
      'a>end',
      'a>x exception',
      'x>y exception',
      'y>end exception',
    ]);
  });

  it('starts another path once one has said where it goes', () => {
    const found = routes(
      step('a', 'a'),
      off('x', { then_to: 'a' }),
      off('y', { then_to: 'end' }),
      off('z'),
      step('b', 'b')
    );

    expect(found.slice(3)).toEqual([
      'a>x exception',
      'x>a exception',
      'a>y exception',
      'y>end exception',
      'a>z exception',
      'z>b exception',
    ]);
  });

  it('forgets a target that has gone', () => {
    expect(routes(step('a', 'a'), off('x', { then_to: 'gone' }), step('b', 'b'))).toContain(
      'x>b exception'
    );
  });

  it('takes the path below a decision for its no', () => {
    expect(routes(asks('ok'), off('x'), step('b', 'b'))).toEqual([
      'start>ok',
      'ok>b Yes',
      'b>end',
      'ok>x exception No',
      'x>b exception',
    ]);
  });

  it('reads a question whose no is the good news', () => {
    expect(routes(asks('wrong', { no_to: 'b' }), off('x'), step('b', 'b'))).toEqual([
      'start>wrong',
      'wrong>b No',
      'b>end',
      'wrong>x exception Yes',
      'x>b exception',
    ]);
  });

  it('enters a path only from the decision that names it', () => {
    const found = routes(asks('ok', { no_to: 'x' }), step('b', 'b'), off('x'));

    expect(found).toContain('ok>x exception No');
    expect(found.filter((route) => route.includes('>x'))).toHaveLength(1);
  });

  it('enters a path only from the exception decision above that names it', () => {
    const found = routes(
      step('a', 'a'),
      off('found', { then_to: 'a', no_to: 'reject' }, 'Found?'),
      off('reject', { then_to: 'end' })
    );

    expect(found.filter((route) => route.includes('>reject'))).toEqual([
      'found>reject exception No',
    ]);
  });

  it('lets a decision on the path go back to its start', () => {
    const found = routes(
      step('a', 'a'),
      off('x'),
      off('fixed', { no_to: 'x' }, 'Fixed?'),
      step('b', 'b')
    );

    expect(found).toContain('a>x exception');
    expect(found).toContain('fixed>b exception Yes');
    expect(found).toContain('fixed>x exception No');
  });

  it('copes with nothing but exceptions', () => {
    expect(routes(off('x'))).toEqual([
      'start>end',
      'start>x exception',
      'x>end exception',
    ]);
  });
});

describe('what comes after a step', () => {
  const entries = entriesOf([
    step('a', 'a', { children: [step('inside', 'i')] }),
    off('x'),
    step('b', 'b'),
  ]);
  const [a, inside, x, b] = entries;

  it('finds an exception straight after a happy step only', () => {
    expect(followedByException(entries, a)).toBe(x);
    expect(followedByException(entries, inside)).toBeNull();
    expect(followedByException(entries, x)).toBeNull();
    expect(followedByException(entries, b)).toBeNull();
  });

  it('finds where the happy path carries on', () => {
    expect(nextHappyStep(entries, a)).toBe(b);
    expect(nextHappyStep(entries, b)).toBeNull();
  });
});
